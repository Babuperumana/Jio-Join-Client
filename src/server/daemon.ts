import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { log } from "../core/logger";
import { JioJoinService } from "../core/service";
import { startHttpServer } from "./http";

interface CliFlags {
  host: string;
  port: number;
  dataDir?: string;
  demo: boolean;
  token?: string;
  verbose: boolean;
  help: boolean;
}

function parseFlags(argv: string[]): CliFlags {
  const flags: CliFlags = {
    host: process.env.JIOJOIN_HOST ?? "127.0.0.1",
    port: Number(process.env.JIOJOIN_PORT ?? "8780") || 8780,
    dataDir: process.env.JIOJOIN_DATA_DIR,
    demo: process.env.JIOJOIN_DEMO === "1",
    token: process.env.JIOJOIN_SERVER_TOKEN,
    verbose: process.env.JIOJOIN_VERBOSE === "1" || process.env.JIOJOIN_VERBOSE === "true",
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") flags.help = true;
    else if (arg === "--demo") flags.demo = true;
    else if (arg === "--verbose" || arg === "-v") flags.verbose = true;
    else if (arg === "--host" && argv[i + 1]) flags.host = argv[++i]!;
    else if (arg === "--port" && argv[i + 1]) flags.port = Number(argv[++i]!) || 8780;
    else if (arg === "--data-dir" && argv[i + 1]) flags.dataDir = argv[++i]!;
    else if (arg === "--token" && argv[i + 1]) flags.token = argv[++i]!;
  }
  return flags;
}

function readPackageVersion(): string {
  try {
    const root = resolve(dirname(new URL(import.meta.url).pathname), "..", "..");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? "1.0.0";
  } catch {
    return "1.0.0";
  }
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.help) {
    console.log(
      [
        "Jio-Join Client Daemon (Linux Server / Headless)",
        "",
        "Usage: jiojoin-daemon [options]",
        "",
        "Options:",
        "  --host <addr>      Bind address (default: 127.0.0.1)",
        "  --port <port>      HTTP / Web UI port (default: 8780)",
        "  --data-dir <dir>   Custom config/state directory",
        "  --token <secret>   API auth token (auto-generated when non-local)",
        "  --demo             Run with simulated router and calling engine",
        "  --verbose, -v      Mirror redacted logs to stderr",
        "  --help, -h         Show this help",
      ].join("\n"),
    );
    return;
  }

  log.setStdout(flags.verbose);

  const service = await JioJoinService.create({
    mode: "server",
    version: readPackageVersion(),
    demo: flags.demo,
    dataDir: flags.dataDir,
    serverUrl: `http://${flags.host === "0.0.0.0" ? "127.0.0.1" : flags.host}:${flags.port}`,
    hooks: {
      onIncoming: (call) => {
        log.info("call", `incoming call ringing from ${call.number || call.name || "unknown"}`);
      },
    },
  });

  const http = await startHttpServer(service, {
    host: flags.host,
    port: flags.port,
    token: flags.token,
  });
  service.store.update({ serverUrl: http.url });
  service.start();

  console.log(`Jio-Join Client Daemon running`);
  console.log(`  Web UI / API : ${http.url}`);
  console.log(`  Data dir     : ${service.dataDir}`);
  if (http.tokenRequired) {
    console.log(`  Auth token   : ${join(service.dataDir, "server-token")} (required for non-local access)`);
  }
  if (flags.demo) {
    console.log(`  Mode         : DEMO (OTP code is 246810)`);
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("app", `received ${signal}; shutting down`);
    await service.shutdown();
    await http.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
