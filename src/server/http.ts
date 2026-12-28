import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { API_METHODS, type Api } from "@shared/types";
import { log } from "../core/logger";
import type { JioJoinService } from "../core/service";
import { writeFileAtomic } from "../core/store/files";

const MAX_RPC_BYTES = 64 * 1024;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

export interface ServerOptions {
  host: string;
  port: number;
  webRoot?: string;
  token?: string;
}

export interface RunningHttpServer {
  url: string;
  tokenRequired: boolean;
  token: string;
  close(): Promise<void>;
}

function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

function resolveWebRoot(explicit?: string): string {
  if (explicit && existsSync(explicit)) return explicit;
  const moduleRoot = resolve(dirname(new URL(import.meta.url).pathname), "..", "..");
  const candidates = [
    join(moduleRoot, "out", "web"),
    join(moduleRoot, "web"),
    join(process.cwd(), "out", "web"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "index.html"))) return dir;
  }
  return candidates[0] ?? join(process.cwd(), "out", "web");
}

function loadOrCreateToken(dataDir: string, explicit?: string): string {
  if (explicit) return explicit;
  const tokenPath = join(dataDir, "server-token");
  try {
    const existing = readFileSync(tokenPath, "utf8").trim();
    if (existing.length >= 16) return existing;
  } catch {
    // Generate on first non-local start.
  }
  const generated = randomBytes(24).toString("hex");
  writeFileAtomic(tokenPath, `${generated}\n`);
  return generated;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function startHttpServer(service: JioJoinService, options: ServerOptions): Promise<RunningHttpServer> {
  const tokenRequired = !isLoopbackHost(options.host) || Boolean(options.token);
  const token = tokenRequired ? loadOrCreateToken(service.dataDir, options.token) : "";
  const webRoot = resolveWebRoot(options.webRoot);
  const sseClients = new Set<ServerResponse>();

  const broadcast = (event: string, payload: unknown) => {
    const data = `event: ${event}\ndata: ${JSON.stringify(payload ?? null)}\n\n`;
    for (const res of sseClients) {
      if (!res.writableEnded) res.write(data);
    }
  };

  const off = service.onEvent((event, payload) => {
    broadcast(event, payload);
  });

  const authorized = (req: IncomingMessage, url: URL): boolean => {
    if (!tokenRequired) return true;
    const auth = req.headers.authorization;
    if (typeof auth === "string" && auth.startsWith("Bearer ")) {
      if (safeEqual(auth.slice(7).trim(), token)) return true;
    }
    const headerToken = req.headers["x-jiojoin-token"];
    if (typeof headerToken === "string" && safeEqual(headerToken.trim(), token)) return true;
    const queryToken = url.searchParams.get("token");
    if (queryToken && safeEqual(queryToken, token)) return true;
    return false;
  };

  const sendJson = (res: ServerResponse, status: number, body: unknown) => {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(text);
  };

  const server: Server = createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

    if (method === "GET" && url.pathname === "/api/health") {
      const state = service.store.get();
      sendJson(res, 200, {
        ok: true,
        mode: state.mode,
        version: state.version,
        line: state.line.status,
        tokenRequired,
      });
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      if (!authorized(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized: valid server token required." });
        return;
      }

      if (method === "GET" && url.pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders?.();
        res.write(`event: state\ndata: ${JSON.stringify(service.store.get())}\n\n`);
        res.write(`event: history\ndata: ${JSON.stringify(service.history.list())}\n\n`);
        sseClients.add(res);
        const keepalive = setInterval(() => {
          if (!res.writableEnded) res.write(": keepalive\n\n");
        }, 20_000);
        req.on("close", () => {
          clearInterval(keepalive);
          sseClients.delete(res);
        });
        return;
      }

      if (method === "POST" && url.pathname.startsWith("/api/rpc/")) {
        const rpcName = url.pathname.slice("/api/rpc/".length) as keyof Api;
        if (!(API_METHODS as readonly string[]).includes(rpcName)) {
          sendJson(res, 404, { ok: false, error: `Unknown RPC method: ${rpcName}` });
          return;
        }
        try {
          const raw = await readBody(req, MAX_RPC_BYTES);
          const parsed = raw.trim() ? (JSON.parse(raw) as { args?: unknown[] }) : {};
          const args = Array.isArray(parsed.args) ? parsed.args : [];
          const fn = service.api[rpcName] as (...a: unknown[]) => Promise<unknown>;
          const result = await fn(...args);
          sendJson(res, 200, { ok: true, result: result ?? null });
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            error: error instanceof Error ? error.message : "RPC call failed",
          });
        }
        return;
      }

      sendJson(res, 404, { ok: false, error: "Not found" });
      return;
    }

    // Serve built Web UI
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405).end();
      return;
    }

    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.(\/|\\|$))+/, "");
    const target = join(webRoot, rel === "/" ? "index.html" : rel);
    const filePath = target.startsWith(webRoot) && existsSync(target) && statSync(target).isFile()
      ? target
      : join(webRoot, "index.html");

    if (!existsSync(filePath)) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Web UI not built yet. Run `npm run build:web` first, or use `npm run cli`.\n");
      return;
    }

    const ext = extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=31536000, immutable",
    });
    if (method === "HEAD") res.end();
    else res.end(readFileSync(filePath));
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(options.port, options.host, () => {
      server.removeListener("error", rejectReady);
      resolveReady();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : options.port;
  const displayHost = options.host === "0.0.0.0" ? "127.0.0.1" : options.host;
  const url = `http://${displayHost}:${actualPort}`;
  log.info("server", `listening on ${options.host}:${actualPort} (webRoot=${webRoot})`);

  return {
    url,
    tokenRequired,
    token,
    close: async () => {
      off();
      for (const client of sseClients) client.end();
      sseClients.clear();
      server.closeAllConnections?.();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        req.destroy();
        rejectBody(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}
