"use client";

import { MemberError } from "../../m/_components/member-error";

export default function SharedReportError({ error, retry }: { error: unknown; retry: () => void }) {
  return <MemberError error={error} retry={retry} />;
}
