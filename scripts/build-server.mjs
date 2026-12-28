import { mkdirSync } from "node:fs";
import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { rolldown } from "rolldown";

const root = resolve(import.meta.dirname, "..");
mkdirSync(resolve(root, "out/server"), { recursive: true });

const externals = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
  "default-gateway",
  "fast-xml-parser",
  "libphonenumber-js",
];

async function bundleEntry(entry, outfile) {
  const bundle = await rolldown({
    input: resolve(root, entry),
    platform: "node",
    external: externals,
    resolve: {
      alias: {
        "@core": resolve(root, "src/core"),
        "@shared": resolve(root, "src/shared"),
      },
    },
  });
  await bundle.write({
    file: resolve(root, outfile),
    format: "esm",
    sourcemap: true,
    banner: "#!/usr/bin/env node",
  });
  await bundle.close();
}

await Promise.all([
  bundleEntry("src/server/daemon.ts", "out/server/daemon.mjs"),
  bundleEntry("src/server/cli.ts", "out/server/cli.mjs"),
]);
console.log("server: built out/server/daemon.mjs and out/server/cli.mjs");
