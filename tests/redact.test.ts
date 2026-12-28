import { describe, expect, it } from "vitest";
import { createRedactor } from "../src/shared/redact";

describe("privacy redactor", () => {
  it("scrubs registered secrets and network identifiers", () => {
    const r = createRedactor();
    r.addSecret("supersecretpass");
    r.addSecret("9876543210");
    const out = r.redact(
      "2026-12-28 user sip:+919876543210@kl.wln.ims.jio.com mac aa:bb:cc:dd:ee:ff uuid 12345678-1234-1234-1234-1234567890ab pwd=supersecretpass ip 2405:201:1000::1",
    );
    expect(out).not.toContain("supersecretpass");
    expect(out).not.toContain("9876543210");
    expect(out).not.toContain("kl.wln.ims.jio.com");
    expect(out).not.toContain("aa:bb:cc:dd:ee:ff");
    expect(out).not.toContain("12345678-1234-1234-1234-1234567890ab");
    expect(out).not.toContain("2405:201:1000::1");
    expect(out).toContain("2026-12-28");
  });
});
