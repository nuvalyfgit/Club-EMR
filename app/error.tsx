"use client";

// Error page for any route without its own (the member pages have theirs).
// Members and staff both land here, so the wording suits either (XC-4).
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold text-zinc-900 dark:text-white">Something went wrong</h1>
      <p className="max-w-md text-zinc-600 dark:text-zinc-400">
        Please try again. If it keeps happening, tell the club&apos;s staff or your administrator
        {digest ? ` and mention reference ${digest}` : ""}.
      </p>
      <Button onClick={() => retry()}>Try again</Button>
    </div>
  );
}
