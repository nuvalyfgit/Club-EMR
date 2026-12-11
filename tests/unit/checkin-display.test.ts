import { describe, expect, it } from "vitest";
import { displayToken, displayTokenClub, displayTokenValid } from "@/lib/checkin-display";
import { jobsAuthorized, processJobsKey } from "@/lib/jobs/key";

const CLUB = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

describe("reception display link (UI-15)", () => {
  it("is valid for its own secret only", () => {
    const token = displayToken(CLUB, "secret-one");
    expect(displayTokenClub(token)).toBe(CLUB);
    expect(displayTokenValid(token, "secret-one")).toBe(true);
    // A new secret ("New display link") retires the old link.
    expect(displayTokenValid(token, "secret-two")).toBe(false);
  });

  it("rejects malformed tokens and another club's key", () => {
    const other = "11111111-2222-4333-8444-555555555555";
    const key = displayToken(CLUB, "s").split(".")[1];
    expect(displayTokenValid(`${other}.${key}`, "s")).toBe(false);
    for (const bad of ["", CLUB, `${CLUB}.`, `${CLUB}.short`, `not-a-uuid.${key}`, `${CLUB}.${key}.x`]) {
      expect(displayTokenClub(bad)).toBeNull();
      expect(displayTokenValid(bad, "s")).toBe(false);
    }
  });
});

describe("background job key (XC-1)", () => {
  it("accepts the server's own key or a long CRON_SECRET, nothing else", () => {
    const key = processJobsKey();
    expect(processJobsKey()).toBe(key);
    expect(jobsAuthorized(`Bearer ${key}`)).toBe(true);
    expect(jobsAuthorized(key)).toBe(false);
    expect(jobsAuthorized(null)).toBe(false);
    expect(jobsAuthorized("Bearer wrong")).toBe(false);

    const before = process.env.CRON_SECRET;
    try {
      process.env.CRON_SECRET = "short";
      expect(jobsAuthorized("Bearer short")).toBe(false);
      process.env.CRON_SECRET = "x".repeat(40);
      expect(jobsAuthorized(`Bearer ${"x".repeat(40)}`)).toBe(true);
    } finally {
      if (before === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = before;
    }
  });
});
