import { memberLang } from "@/features/member/language";

// Shown while the member's page loads on a slow phone connection.
export default async function MemberLoading() {
  const { t } = await memberLang();
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 rounded-2xl bg-zinc-200/80 motion-safe:animate-pulse dark:bg-zinc-800" />
        <div className="h-5 w-40 rounded bg-zinc-200/80 motion-safe:animate-pulse dark:bg-zinc-800" />
      </div>
      <div className="h-56 rounded-3xl bg-white/70 motion-safe:animate-pulse dark:bg-zinc-900/70" />
      <span className="sr-only">{t.loading}</span>
    </div>
  );
}
