import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { provisioningRefusal } from "../src/core/reasons";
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

  it("decrypts X-Content-Encrypted JUICE 3.0 XML replies and rejects invalid ciphertext", () => {
    const xml = readFileSync(join(import.meta.dirname, "fixtures", "provisioning.xml"), "utf8");
    const key = createHash("sha256").update("#L*13i!p&15*U~%0", "utf8").digest();
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", key, iv);
    const encrypted = Buffer.concat([iv, cipher.update(xml, "utf8"), cipher.final()]).toString("base64");

    const decrypted = parseProvisioningReply({
      status: 200,
      headers: { "x-content-encrypted": "true", "content-type": "application/xml" },
      body: encrypted,
    });
    expect(decrypted.kind).toBe("config");
    if (decrypted.kind === "config") {
      expect(decrypted.line.sipPort).toBe(5068);
      expect(decrypted.line.publicIdentity).toMatch(/^sip:/);
    }

    const badEncrypted = parseProvisioningReply({
      status: 200,
      headers: { "x-content-encrypted": "true", "content-type": "application/xml" },
      body: "X+CejTJhcGLBWhCQQyvLd+FJ",
    });
    expect(badEncrypted).toEqual({ kind: "rejected", status: 200, reason: "undecryptable reply" });
    if (badEncrypted.kind === "rejected") {
      expect(provisioningRefusal(badEncrypted)).toContain("X-Content-Encrypted");
    }

    expect(
      parseProvisioningReply({
        status: 200,
        headers: { "content-type": "text/plain" },
        body: "unexpected",
      }),
    ).toEqual({ kind: "rejected", status: 200, reason: "unexpected reply" });

    expect(
      parseProvisioningReply({
        status: 200,
        headers: {},
        body: "",
      }),
    ).toEqual({ kind: "rejected", status: 200, reason: "empty reply" });
  });

  it("builds provisioning and dial URIs properly", () => {
    const path = buildProvisioningPath({ deviceId: "02:11:22:33:44:55", deviceName: "My Linux Server!" });
    expect(path).toContain("mac_address=02%3A11%3A22%3A33%3A44%3A55");
    expect(path).not.toContain("op_type=");
    expect(buildDialUri("*21#", "ims.example")).toBe("sip:*21%23@ims.example;phone-context=ims.example;user=phone");
  });
});
