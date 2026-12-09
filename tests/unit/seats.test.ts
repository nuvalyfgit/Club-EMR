// Staff account limits per role: the rules both panels share.
import { describe, expect, it } from "vitest";
import { effectiveLimit, fullReason, isFull, isOver, seatProblem, seatText, seatUsage, SEAT_ROLE_KEYS } from "@/lib/access/seats";
import { SYSTEM_ROLE_KEYS } from "@/lib/access/roles";

describe("account limits per role", () => {
  it("covers every role a club has", () => {
    expect([...SEAT_ROLE_KEYS].sort()).toEqual([...SYSTEM_ROLE_KEYS].sort());
  });

  it("uses the club's own limit if the platform set one, otherwise the plan's", () => {
    expect(effectiveLimit(1, undefined)).toBe(1);
    expect(effectiveLimit(1, { maxUsers: 3 })).toBe(3);
    expect(effectiveLimit(1, { maxUsers: null })).toBeNull(); // bought unlimited
    expect(effectiveLimit(undefined, undefined)).toBeNull(); // plan sets no limit
    expect(effectiveLimit(null, { maxUsers: 2 })).toBe(2);
  });

  it("allows the last place and refuses one more", () => {
    const limits = { club_manager: 1, coach: 2, reception: null };
    expect(seatProblem(limits, {}, ["club_manager"])).toBeNull();
    expect(seatProblem(limits, { coach: 1 }, ["coach"])).toBeNull();
    expect(seatProblem(limits, { reception: 40 }, ["reception"])).toBeNull();
    expect(seatProblem(limits, { pharmacist: 9 }, ["pharmacist"])).toBeNull(); // not limited
    expect(seatProblem(limits, { club_manager: 1 }, ["club_manager"])).toBe(
      "Your plan allows 1 Club Manager account, and it is in use. Disable an account that is no longer needed, or contact NuvaLyf to add more.",
    );
  });

  it("says a role is not in the plan when its limit is 0", () => {
    expect(seatProblem({ pharmacist: 0 }, {}, ["pharmacist"])).toBe("Your plan does not include pharmacist accounts. Contact NuvaLyf to add them.");
    expect(seatProblem({ pharmacist: 0, club_manager: 1 }, { club_manager: 1 }, ["club_manager", "pharmacist"])).toMatch(/^Your plan does not include pharmacist accounts. Your plan allows 1 Club Manager account, and it is in use./);
  });

  it("names every full role when a person would take several", () => {
    const problem = seatProblem({ club_manager: 1, coach: 2 }, { club_manager: 1, coach: 2 }, ["club_manager", "coach", "pharmacist"]);
    expect(problem).toMatch(/^Your plan allows 1 Club Manager account and 2 Nutrition Coach accounts, and they are in use\./);
  });

  it("reports use against each limit, over the limit after a downgrade too", () => {
    const usage = seatUsage({ club_manager: 1, coach: 1 }, { club_manager: 1, coach: 3, reception: 2 });
    const by = (key: string) => usage.find((s) => s.key === key)!;
    expect(by("club_manager")).toMatchObject({ name: "Club Manager", used: 1, limit: 1 });
    expect(isFull(by("club_manager"))).toBe(true);
    expect(isOver(by("club_manager"))).toBe(false);
    expect(isOver(by("coach"))).toBe(true);
    expect(by("reception")).toMatchObject({ used: 2, limit: null });
    expect(isFull(by("reception"))).toBe(false);
    expect(seatText(by("club_manager"))).toBe("1 of 1");
    expect(seatText(by("reception"))).toBe("2 (no limit)");
    expect(fullReason(by("club_manager"))).toMatch(/^Plan limit reached: 1 of 1 in use./);
    expect(fullReason(by("reception"))).toBeUndefined();
    expect(fullReason({ used: 0, limit: 0 })).toBe("Not included in your plan. Contact NuvaLyf to add it.");
  });
});
