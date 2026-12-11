// AD-14: an organisation's owner suspends, restores and deletes (closes) a
// club; NuvaLyf's own suspension can't be lifted from the Admin panel, and
// NuvaLyf can bring back a deleted club.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withProvisioner } from "@/lib/db";
import { clinics } from "@/lib/db/schema";
import { onboardOrganization } from "@/features/platform/onboarding.service";
import { setClubStatus } from "@/features/platform/organizations.service";
import { changeClubLifecycle } from "@/features/admin/club-lifecycle.service";
import { housekeepingClubs } from "@/features/jobs/housekeeping";
import { ownerSql } from "./test-db";

const META = { ipAddress: "203.0.113.9", userAgent: "vitest" };
const OPERATOR = "00000000-0000-4000-8000-0000000000aa";
const ADMIN = "00000000-0000-4000-8000-0000000000bb";
const owner = ownerSql();
let orgId: string;
let otherOrgId: string;
let first: { id: string; code: string };
let second: { id: string; code: string };

const change = (clinicId: string, c: Parameters<typeof changeClubLifecycle>[1]["change"], organizationId = orgId) =>
  withProvisioner((tx) => changeClubLifecycle(tx, { organizationId, clinicId, adminId: ADMIN, change: c })).then(
    () => "ok",
    (e: Error) => e.message,
  );
const club = (id: string) => withProvisioner(async (tx) => (await tx.select().from(clinics).where(eq(clinics.id, id)))[0]);

beforeAll(async () => {
  const code = `life-${Date.now().toString(36)}`.slice(0, 30);
  const org = await withProvisioner((tx) =>
    onboardOrganization(tx, { name: "Org life", code, planId: null, timezone: "Asia/Kolkata", owner: { name: "Owner", email: `owner@${code}.test` }, clubs: [{ name: "Life one", code: `${code}-a` }, { name: "Life two", code: `${code}-b` }] }, OPERATOR, META),
  );
  orgId = org.organizationId;
  [first, second] = org.clubs;
  const other = await withProvisioner((tx) =>
    onboardOrganization(tx, { name: "Org other", code: `${code}-o`.slice(0, 30), planId: null, timezone: "Asia/Kolkata", owner: { name: "Owner", email: `owner@${code}-o.test` }, clubs: [{ name: "Other", code: `${code}-oc`.slice(0, 40) }] }, OPERATOR, META),
  );
  otherOrgId = other.organizationId;
});

afterAll(async () => {
  await owner.end();
});

describe("club lifecycle (AD-14)", () => {
  it("lets the owner suspend and restore their own suspension, but not NuvaLyf's", async () => {
    expect(await change(first.id, { to: "suspend", reason: "Renovation" })).toBe("ok");
    expect(await club(first.id)).toMatchObject({ status: "suspended", suspendedBy: "organization", suspendedReason: "Renovation" });
    expect(await housekeepingClubs()).not.toContain(first.id);
    expect(await change(first.id, { to: "suspend", reason: "again" })).toMatch(/already suspended/);
    expect(await change(first.id, { to: "restore" })).toBe("ok");
    expect(await club(first.id)).toMatchObject({ status: "active", suspendedBy: null, suspendedAt: null });

    await withProvisioner((tx) => setClubStatus(tx, { clinicId: first.id, status: "suspended", reason: "Unpaid" }));
    expect(await club(first.id)).toMatchObject({ status: "suspended", suspendedBy: "platform" });
    expect(await change(first.id, { to: "restore" })).toMatch(/only NuvaLyf can restore/);
    await withProvisioner((tx) => setClubStatus(tx, { clinicId: first.id, status: "active" }));
  });

  it("never touches another organisation's club", async () => {
    expect(await change(first.id, { to: "suspend", reason: "x" }, otherOrgId)).toMatch(/Club not found/);
    expect((await club(first.id)).status).toBe("active");
  });

  it("deletes a club only with its code typed, never the last one, and NuvaLyf can bring it back", async () => {
    expect(await change(second.id, { to: "close", reason: "Lease ended", confirmCode: "wrong" })).toMatch(/Type the club's code/);
    expect(await change(second.id, { to: "close", reason: "Lease ended", confirmCode: second.code.toUpperCase() })).toBe("ok");
    expect(await club(second.id)).toMatchObject({ status: "closed", closedBy: ADMIN, closedReason: "Lease ended" });
    expect(await housekeepingClubs()).not.toContain(second.id);
    // Gone from the Admin panel: every further change is refused.
    expect(await change(second.id, { to: "restore" })).toMatch(/Club not found/);
    // The organisation's only club left can't be deleted.
    expect(await change(first.id, { to: "close", reason: "x", confirmCode: first.code })).toMatch(/only club/);

    await withProvisioner((tx) => setClubStatus(tx, { clinicId: second.id, status: "active" }));
    expect(await club(second.id)).toMatchObject({ status: "active", closedAt: null, closedBy: null, closedReason: null });
  });
});
