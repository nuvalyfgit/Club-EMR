import Link from "next/link";
import { AuthLayout, Notice } from "@/components/app/auth-layout";
import { requireOperator } from "@/lib/auth/platform-session";
import { withPlatform } from "@/lib/db";
import { OPERATOR_TWO_STEP_REQUIRED } from "@/features/auth/mfa";
import { operatorMfaStatus } from "@/features/platform/operator-mfa.service";
import { OperatorTwoStep } from "./OperatorTwoStep";

export const metadata = { title: "Two-step sign-in · Super Admin" };

export default async function OperatorTwoStepPage() {
  const operator = await requireOperator({ allowPendingMfa: true });
  const status = await withPlatform((db) => operatorMfaStatus(db, operator.id));
  return (
    <AuthLayout
      accent="platform"
      badge="Super Admin"
      heading={<>A code from your phone, as well as your password.</>}
      subheading={
        OPERATOR_TWO_STEP_REQUIRED
          ? "Required for every Super Admin account: operator accounts can suspend every club on the platform. Once on, this computer asks for the code once a day."
          : "Optional, and strongly recommended: operator accounts can suspend every club on the platform. Once on, this computer asks for the code once a day."
      }
      title="Two-step sign-in"
      description={`Signed in as ${operator.email}`}
    >
      {operator.mustEnrollMfa && <Notice tone="info">Set up two-step sign-in to continue.</Notice>}
      {status.enabled && <Notice tone="info">On. {status.recoveryLeft} of 10 recovery codes left.</Notice>}
      <OperatorTwoStep enabled={status.enabled} required={OPERATOR_TWO_STEP_REQUIRED} />
      {!operator.mustEnrollMfa && (
        <Link href="/platform" className="block text-center text-sm font-medium text-(--accent-text) hover:underline">
          Back to the console
        </Link>
      )}
    </AuthLayout>
  );
}
