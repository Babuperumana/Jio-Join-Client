import { describe, expect, it } from "vitest";
import { discoverRouter } from "../src/core/router/discovery";

describe("Linux router discovery", () => {
  it("ignores non-private IPv4 candidates and succeeds on valid gateway", async () => {
    const result = await discoverRouter({
      resolve4: async () => ["8.8.8.8"],
      gateway4: async () => "192.168.31.1",
      probe: async (addr) =>
        addr === "192.168.31.1" ? { ok: true, server: "JIDU6911/JUICEJFV-1.5.5" } : { ok: false, reason: "no" },
    });
    expect(result).toEqual({
      status: "found",
      router: { address: "192.168.31.1", source: "gateway", server: "JIDU6911/JUICEJFV-1.5.5" },
    });
  });

  it("falls back to Avahi mDNS and stock IPs when DNS and gateway fail", async () => {
    const result = await discoverRouter({
      resolve4: async () => [],
      gateway4: async () => null,
      mdns: async () => ["192.168.29.1"],
      fallbacks: ["192.168.31.1"],
      probe: async (addr) =>
        addr === "192.168.29.1" ? { ok: true, server: "JIDU/JUICE" } : { ok: false, reason: "timeout" },
    });
    expect(result.status).toBe("found");
    if (result.status === "found") expect(result.router.source).toBe("mdns");
  });
});
