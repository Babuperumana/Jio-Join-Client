import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JioJoinService } from "../src/core/service";
import { startHttpServer } from "../src/server/http";

describe("Linux server HTTP/SSE API", () => {
  const dirs: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "jiojoin-client-test-"));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("serves health, enforces RPC whitelist, and runs demo onboarding & dial", async () => {
    const service = await JioJoinService.create({
      mode: "server",
      version: "1.0.0",
      demo: true,
      dataDir: tempDir(),
    });
    const server = await startHttpServer(service, { host: "127.0.0.1", port: 0 });
    try {
      const health = (await fetch(`${server.url}/api/health`).then((r) => r.json())) as {
        ok: boolean;
        mode: string;
      };
      expect(health.ok).toBe(true);
      expect(health.mode).toBe("server");

      // Unknown RPC method is rejected
      const badRpc = await fetch(`${server.url}/api/rpc/evalCode`, { method: "POST", body: "{}" });
      expect(badRpc.status).toBe(404);

      // Demo onboarding + call flow
      await fetch(`${server.url}/api/rpc/discover`, { method: "POST", body: "{}" });
      const checkRes = (await fetch(`${server.url}/api/rpc/checkDevice`, {
        method: "POST",
        body: JSON.stringify({ args: ["Ubuntu Server"] }),
      }).then((r) => r.json())) as { result: string };
      expect(checkRes.result).toBe("authorise");

      await fetch(`${server.url}/api/rpc/requestOtp`, { method: "POST", body: "{}" });
      await fetch(`${server.url}/api/rpc/submitOtp`, {
        method: "POST",
        body: JSON.stringify({ args: ["246810"] }),
      });

      const stateRes = (await fetch(`${server.url}/api/rpc/getState`, { method: "POST", body: "{}" }).then((r) =>
        r.json(),
      )) as { result: { account: { deviceName: string; number: string } } };
      expect(stateRes.result.account.deviceName).toBe("Ubuntu Server");
      expect(stateRes.result.account.number).toContain("+91");

      // Diagnostics redaction works over RPC
      const diag = (await fetch(`${server.url}/api/rpc/exportDiagnostics`, { method: "POST", body: "{}" }).then((r) =>
        r.json(),
      )) as { result: { ok: boolean; content: string } };
      expect(diag.result.ok).toBe(true);
      expect(diag.result.content).toContain("Jio-Join Client diagnostics");
    } finally {
      await service.shutdown();
      await server.close();
    }
  });

  it("enforces bearer token when explicitly configured", async () => {
    const service = await JioJoinService.create({
      mode: "server",
      version: "1.0.0",
      demo: true,
      dataDir: tempDir(),
    });
    const server = await startHttpServer(service, {
      host: "127.0.0.1",
      port: 0,
      token: "test-secret-token-123456",
    });
    try {
      const unauth = await fetch(`${server.url}/api/rpc/getState`, { method: "POST", body: "{}" });
      expect(unauth.status).toBe(401);

      const auth = await fetch(`${server.url}/api/rpc/getState`, {
        method: "POST",
        headers: { Authorization: "Bearer test-secret-token-123456" },
        body: "{}",
      });
      expect(auth.status).toBe(200);
    } finally {
      await service.shutdown();
      await server.close();
    }
  });
});
