import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

const shared = resolve(import.meta.dirname, "src/shared");
const core = resolve(import.meta.dirname, "src/core");

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: resolve(import.meta.dirname, "src/desktop/main.ts"),
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
    resolve: { alias: { "@core": core, "@shared": shared } },
  },
  preload: {
    build: {
      rollupOptions: {
        input: resolve(import.meta.dirname, "src/preload/index.ts"),
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
    resolve: { alias: { "@shared": shared } },
  },
  renderer: {
    resolve: {
      alias: { "@": resolve(import.meta.dirname, "src/renderer/src"), "@shared": shared },
    },
    plugins: [react(), tailwindcss()],
  },
});
