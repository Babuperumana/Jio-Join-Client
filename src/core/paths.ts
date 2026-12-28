import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Resolves XDG-compliant configuration/data paths for both Linux Desktop and Linux Server. */
export function resolveDataDir(demo: boolean, customDir?: string): string {
  if (customDir) return resolve(customDir);
  if (demo) {
    return process.env.JIOJOIN_DEMO_DATA ?? join(xdgConfigHome(), "Jio-Join Client Demo");
  }
  return process.env.JIOJOIN_DATA_DIR ?? join(xdgConfigHome(), "Jio-Join Client");
}

function xdgConfigHome(): string {
  return process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
}

/** Finds the compiled Linux native engine binary across dev, bundled server, and AppImage/deb layouts. */
export function resolveEngineBinary(appRoot?: string): string {
  if (process.env.JIOJOIN_ENGINE_PATH) return process.env.JIOJOIN_ENGINE_PATH;
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const target = `linux-${arch}`;
  const candidates: string[] = [];

  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(join(resourcesPath, "engine", "jiojoin-engine"));
  }
  if (appRoot) {
    candidates.push(join(appRoot, "engine", "dist", target, "jiojoin-engine"));
  }
  // When running from out/server/daemon.mjs or src/server/daemon.ts
  const here =
    typeof import.meta.dirname === "string"
      ? import.meta.dirname
      : typeof import.meta.url === "string"
        ? dirname(new URL(import.meta.url).pathname)
        : process.cwd();
  const moduleRoot = resolve(here, "..", "..");
  candidates.push(join(moduleRoot, "engine", "dist", target, "jiojoin-engine"));
  candidates.push(join(process.cwd(), "engine", "dist", target, "jiojoin-engine"));
  candidates.push("/usr/local/lib/jio-join-client/jiojoin-engine");
  candidates.push("/usr/lib/jio-join-client/jiojoin-engine");

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0] ?? join(process.cwd(), "engine", "dist", target, "jiojoin-engine");
}
