import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const data = mkdtempSync(join(tmpdir(), "jiojoin-client-shots-"));
const electron = join(root, "node_modules", ".bin", "electron");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const result = spawnSync(electron, ["."], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...env,
    JIOJOIN_DEMO: "1",
    JIOJOIN_DEMO_DATA: data,
    JIOJOIN_SHOTS: join(root, "docs", "screenshots"),
  },
});
rmSync(data, { recursive: true, force: true });
process.exit(result.status ?? 1);
