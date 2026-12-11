"use client";

// Last-resort error page when the root layout itself fails (XC-4). It replaces
// the whole document, so it brings its own <html> and <body> and its own
// stylesheet import. Wording suits members and staff alike.
import "./globals.css";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col items-center justify-center gap-4 bg-zinc-50 p-6 text-center dark:bg-zinc-950">
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-white">Something went wrong</h1>
        <p className="max-w-md text-zinc-600 dark:text-zinc-400">
          Please try again in a moment. If it keeps happening, tell the club{digest ? ` and mention reference ${digest}` : ""}.
        </p>
        <button
          type="button"
          onClick={() => retry()}
          className="min-h-11 rounded-xl bg-zinc-900 px-5 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
        >
          Try again
        </button>
      </body>
    </html>
  );
}
