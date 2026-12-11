import { Layers } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireOperator } from "@/lib/auth/platform-session";
import { withPlatform } from "@/lib/db";
import { listPlans } from "@/features/platform/plans.service";
import { MODULES, OFFERED_MODULE_KEYS, isModuleKey } from "@/lib/access/modules";
import { roleName, SEAT_ROLE_KEYS } from "@/lib/access/seats";
import { formatMoney } from "@/lib/money";
import { BILLING_CYCLES } from "@/features/platform/subscription-rules";
import { ClonePlanDialog, CreatePlanDialog, EditPlanDialog } from "./PlanForms";

export const metadata = { title: "Plans · Super Admin" };

export default async function PlansPage() {
  const operator = await requireOperator();
  const plans = await withPlatform((db) => listPlans(db));
  const canEdit = operator.role === "platform_admin";

  const moduleOptions = OFFERED_MODULE_KEYS.map((key) => ({
    key,
    name: MODULES[key].name,
    description: MODULES[key].description,
    requires: MODULES[key].requires.map((r) => MODULES[r].name),
  }));

  return (
    <PageShell>
      <PageHeader
        icon={Layers}
        title="Plans"
        description="Which optional modules each plan includes, its limits and its price. Every organisation needs a plan: one without a plan has every optional module off and no limits."
        actions={canEdit ? <CreatePlanDialog modules={moduleOptions} /> : undefined}
      />

      {plans.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Layers}
            title="No plans yet"
            description={canEdit ? "Create a plan before onboarding organisations." : "A Platform Admin needs to create plans."}
          />
        </Panel>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => (
            <Panel
              key={plan.id}
              title={
                <span className="flex items-center gap-2">
                  {plan.name}
                  {!plan.isActive && <StatusBadge tone="neutral">Retired</StatusBadge>}
                </span>
              }
              description={[
                `${plan.organizationCount} organisation${plan.organizationCount === 1 ? "" : "s"}`,
                plan.maxClubs ? `up to ${plan.maxClubs} clubs` : "any number of clubs",
                plan.maxAdmins ? `up to ${plan.maxAdmins} admin users` : "any number of admin users",
              ].join(" · ")}
              actions={
                canEdit ? (
                  <>
                    <ClonePlanDialog id={plan.id} name={plan.name} />
                    <EditPlanDialog
                      plan={{
                        id: plan.id,
                        name: plan.name,
                        description: plan.description,
                        maxClubs: plan.maxClubs,
                        maxAdmins: plan.maxAdmins,
                        price: plan.price,
                        billingCycle: plan.billingCycle,
                        isActive: plan.isActive,
                        modules: plan.modules,
                        seatLimits: plan.seatLimits,
                      }}
                      modules={moduleOptions}
                    />
                  </>
                ) : undefined
              }
            >
              <p className="mb-4 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {plan.price ? (
                  <>
                    {formatMoney(plan.price, "INR")}
                    <span className="font-normal text-zinc-500"> {BILLING_CYCLES.find((c) => c.value === plan.billingCycle)?.label.toLowerCase() ?? "per cycle not set"}</span>
                  </>
                ) : (
                  <span className="font-normal text-zinc-500">No price set</span>
                )}
              </p>
              {plan.description && <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">{plan.description}</p>}
              <ul className="space-y-2 text-sm">
                <li className="flex items-center justify-between">
                  <span className="text-zinc-700 dark:text-zinc-300">Members, check-in, packages and billing</span>
                  <StatusBadge tone="success">Included</StatusBadge>
                </li>
                {OFFERED_MODULE_KEYS.map((key) => {
                  const included = plan.modules.filter(isModuleKey).includes(key);
                  return (
                    <li key={key} className="flex items-center justify-between">
                      <span className={included ? "text-zinc-700 dark:text-zinc-300" : "text-zinc-400"}>{MODULES[key].name}</span>
                      {included ? <StatusBadge tone="accent">On</StatusBadge> : <span className="text-xs text-zinc-400">Off</span>}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-5 mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Staff accounts per club</p>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                {SEAT_ROLE_KEYS.map((key) => (
                  <li key={key} className="flex items-center justify-between">
                    <span className="text-zinc-700 dark:text-zinc-300">{roleName(key)}</span>
                    <span className={plan.seatLimits[key] === undefined ? "text-xs text-zinc-400" : "font-medium tabular-nums text-zinc-900 dark:text-zinc-100"}>
                      {plan.seatLimits[key] ?? "No limit"}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      )}
    </PageShell>
  );
}
