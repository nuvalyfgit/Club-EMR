"use client";

import { MemberError } from "../_components/member-error";

export default function MemberPageError({ error, retry }: { error: unknown; retry: () => void }) {
  return <MemberError error={error} retry={retry} />;
}
