import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EngineProcess } from "../src/core/engine/process";

const arch = process.arch === "arm64" ? "arm64" : "x64";
const binary =
  process.env.JIOJOIN_ENGINE_PATH ?? join(import.meta.dirname, "..", "engine", "dist", `linux-${arch}`, "jiojoin-engine");

describe.skipIf(!existsSync(binary))("Linux native calling engine", () => {
  it("starts, reports TLS + AMR codecs, and lists audio devices", async () => {
    process.env.JIOJOIN_ENGINE_NULL_AUDIO = "1";
    const engine = new EngineProcess(binary);
    try {
      const hello = await engine.start();
      expect(hello.protocol).toBe(1);
      expect(hello.pjsip).toBe("2.17");
      expect(hello.tls).toBe(true);
      expect(hello.codecs).toEqual(["AMR-WB/16000/1", "AMR/8000/1", "PCMU/8000/1"]);
      const devices = await engine.request<{ devices: unknown[] }>("devices");
      expect(Array.isArray(devices.devices)).toBe(true);
    } finally {
      await engine.stop();
    }
  });
});
