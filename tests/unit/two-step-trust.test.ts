import { describe, expect, it } from "vitest";
import { MAX_REMEMBERED, endOfToday, isRememberedToday, mintTrustToken, withTrustToken, type TrustSubject } from "@/lib/auth/two-step-trust";

const SECRET = "test-secret-for-two-step-trust-0123456789";
const now = new Date("2026-11-26T10:00:00.000Z"); // 15:30 in India
const later = new Date("2026-11-26T18:29:00.000Z"); // 23:59 in India
const tomorrow = new Date("2026-11-26T18:31:00.000Z"); // 00:01 next day in India

const asha: TrustSubject = { id: "11111111-1111-4111-8111-111111111111", mfaEnabledAt: new Date("2026-10-01T09:00:00Z"), sessionVersion: 3 };
const ravi: TrustSubject = { id: "22222222-2222-4222-8222-222222222222", mfaEnabledAt: new Date("2026-10-02T09:00:00Z"), sessionVersion: 1 };

function remembered(subject: TrustSubject, at = now) {
  const { value } = withTrustToken(undefined, mintTrustToken(SECRET, "clinic", subject, endOfToday(at, "Asia/Kolkata")), at);
  return value;
}

describe("endOfToday", () => {
  it("is the next midnight in the clinic's time zone", () => {
    expect(endOfToday(now, "Asia/Kolkata").toISOString()).toBe("2026-11-26T18:30:00.000Z");
    expect(endOfToday(now, "UTC").toISOString()).toBe("2026-11-27T00:00:00.000Z");
  });
});

describe("remembering two-step for today", () => {
  it("skips the code for the same person until midnight, and not after", () => {
    const cookie = remembered(asha);
    expect(isRememberedToday(cookie, SECRET, "clinic", asha, now)).toBe(true);
    expect(isRememberedToday(cookie, SECRET, "clinic", asha, later)).toBe(true);
    expect(isRememberedToday(cookie, SECRET, "clinic", asha, tomorrow)).toBe(false);
  });

  it("does not let one person's token sign in another", () => {
    expect(isRememberedToday(remembered(asha), SECRET, "clinic", ravi, now)).toBe(false);
  });

  it("is cancelled by a password change (session version) or a new two-step setup", () => {
    const cookie = remembered(asha);
    expect(isRememberedToday(cookie, SECRET, "clinic", { ...asha, sessionVersion: 4 }, now)).toBe(false);
    expect(isRememberedToday(cookie, SECRET, "clinic", { ...asha, mfaEnabledAt: new Date("2026-11-26T09:00:00Z") }, now)).toBe(false);
  });

  it("is bound to the panel and the secret", () => {
    const cookie = remembered(asha);
    expect(isRememberedToday(cookie, SECRET, "platform", asha, now)).toBe(false);
    expect(isRememberedToday(cookie, "another-secret-entirely-0123456789", "clinic", asha, now)).toBe(false);
  });

  it("rejects a token whose expiry was pushed forward", () => {
    const [v, id, exp, sig] = remembered(asha).split(".");
    const forged = [v, id, String(Number(exp) + 86400), sig].join(".");
    expect(isRememberedToday(forged, SECRET, "clinic", asha, tomorrow)).toBe(false);
  });

  it("ignores junk in the cookie", () => {
    for (const junk of [undefined, "", "~~~", "t1.x", "t1.a.b.c", "t2.id.9999999999.sig", "t1.id.99.sig.extra"]) {
      expect(isRememberedToday(junk, SECRET, "clinic", asha, now)).toBe(false);
    }
  });

  it("keeps several people on a shared counter computer", () => {
    const first = remembered(asha);
    const both = withTrustToken(first, mintTrustToken(SECRET, "clinic", ravi, endOfToday(now, "Asia/Kolkata")), now).value;
    expect(isRememberedToday(both, SECRET, "clinic", asha, now)).toBe(true);
    expect(isRememberedToday(both, SECRET, "clinic", ravi, now)).toBe(true);
  });

  it("replaces a person's old token, drops expired ones, and keeps at most the newest few", () => {
    const yesterday = new Date("2026-11-25T10:00:00.000Z");
    let cookie = remembered(ravi, yesterday);
    cookie = withTrustToken(cookie, mintTrustToken(SECRET, "clinic", asha, endOfToday(now, "Asia/Kolkata")), now).value;
    expect(cookie.split("~")).toHaveLength(1); // ravi's expired token is gone

    for (let i = 0; i < MAX_REMEMBERED + 3; i++) {
      const someone = { ...ravi, id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` };
      cookie = withTrustToken(cookie, mintTrustToken(SECRET, "clinic", someone, endOfToday(now, "Asia/Kolkata")), now).value;
    }
    expect(cookie.split("~")).toHaveLength(MAX_REMEMBERED);
    expect(isRememberedToday(cookie, SECRET, "clinic", asha, now)).toBe(false); // the oldest dropped off
  });
});
