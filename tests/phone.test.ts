import { describe, expect, it } from "vitest";
import { canonicalNumber, formatAsTyped, formatNumber, sanitizeDialInput, toDialString } from "../src/shared/phone";

describe("phone number formatting", () => {
  it("adds trunk prefix 0 for 10-digit Indian numbers", () => {
    expect(toDialString("9876543210")).toEqual({ ok: true, dial: "09876543210" });
    expect(toDialString("+91 98765 43210")).toEqual({ ok: true, dial: "09876543210" });
    expect(toDialString("00919876543210")).toEqual({ ok: true, dial: "09876543210" });
  });

  it("keeps short codes, toll-free, and service codes intact", () => {
    expect(toDialString("112")).toEqual({ ok: true, dial: "112" });
    expect(toDialString("18001234567")).toEqual({ ok: true, dial: "18001234567" });
    expect(toDialString("*21#")).toEqual({ ok: true, dial: "*21#" });
  });

  it("converts international + numbers to 00 prefix", () => {
    expect(toDialString("+14155552671")).toEqual({ ok: true, dial: "0014155552671" });
  });

  it("canonicalizes and formats display numbers", () => {
    expect(canonicalNumber("09876543210")).toBe("+919876543210");
    expect(formatNumber("09876543210")).toBe("+91 98765 43210");
    expect(formatAsTyped("9876543210")).toBe("98765 43210");
    expect(sanitizeDialInput("tel:+91 (987) 654-3210")).toBe("+919876543210");
  });
});
