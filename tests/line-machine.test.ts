import { describe, expect, it } from "vitest";
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS, SIGNED_OUT, backoffDelay, reduceLine } from "../src/core/line/machine";

describe("line state machine", () => {
  it("backs off exponentially with jitter up to 5 minutes", () => {
    expect(backoffDelay(0, 0)).toBe(BACKOFF_BASE_MS / 2);
    expect(backoffDelay(0, 1)).toBe(BACKOFF_BASE_MS);
    expect(backoffDelay(20, 1)).toBe(BACKOFF_MAX_MS);
  });

  it("transitions cleanly through sign-in, registered, failure, and needs-otp", () => {
    const ctx = { now: 1_000, random: 0.5 };
    const step1 = reduceLine(SIGNED_OUT, { type: "sign-in" }, ctx);
    expect(step1.state.status).toBe("connecting");

    const step2 = reduceLine(step1.state, { type: "registered" }, ctx);
    expect(step2.state.status).toBe("registered");

    const step3 = reduceLine(step2.state, { type: "failed", reason: "Lost link" }, ctx);
    expect(step3.state.status).toBe("retrying");
    expect(step3.effects.some((e) => e.type === "schedule-retry")).toBe(true);

    const step4 = reduceLine(step1.state, { type: "otp-required" }, ctx);
    expect(step4.state.status).toBe("needs-otp");
    expect(step4.effects).toEqual([{ type: "cancel-retry" }, { type: "stop" }]);
  });
});
