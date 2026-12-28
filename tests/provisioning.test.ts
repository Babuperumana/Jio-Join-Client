import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDialUri,
  buildProvisioningPath,
  parseProvisioningReply,
  parseProvisioningXml,
} from "../src/core/router/provisioning";

describe("router provisioning", () => {
  it("parses provisioning XML fixture", () => {
    const xml = readFileSync(join(import.meta.dirname, "fixtures", "provisioning.xml"), "utf8");
    const parsed = parseProvisioningXml(xml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.line.sipPort).toBe(5068);
      expect(parsed.line.publicIdentity).toMatch(/^sip:/);
    }
  });

  it("handles 407 and empty-body OTP challenges without false positives", () => {
    expect(parseProvisioningReply({ status: 407, headers: {}, body: "" })).toEqual({ kind: "not-authorised" });
    expect(
      parseProvisioningReply({
        status: 200,
        headers: { "set-cookie": ["JSESSIONID=abc; Path=/"], "x-amn": "+91******10" },
        body: "",
      }),
    ).toEqual({ kind: "otp-required", cookie: "JSESSIONID=abc", sentTo: "+91******10" });
  });

  it("builds provisioning and dial URIs properly", () => {
    const path = buildProvisioningPath({ deviceId: "02:11:22:33:44:55", deviceName: "My Linux Server!" });
    expect(path).toContain("mac_address=02%3A11%3A22%3A33%3A44%3A55");
    expect(path).not.toContain("op_type=");
    expect(buildDialUri("*21#", "ims.example")).toBe("sip:*21%23@ims.example;phone-context=ims.example;user=phone");
  });
});
