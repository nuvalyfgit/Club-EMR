"use client";

// XC-3: a club's logo, chosen from a file and sent as a data: URL. The server
// checks the real file type and size again (features/settings/logo.ts).
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { ImageUp, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { buttonClass } from "@/components/app/buttons";
import { updateClubLogoAction } from "@/features/admin/org-admin.actions";

const TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_BYTES = 200 * 1024;

export function LogoUpload({ clubId, current, canEdit }: { clubId: string; current: string | null; canEdit: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function save(logo: string) {
    setPending(true);
    setError(null);
    const result = await updateClubLogoAction({ clubId, logo });
    setPending(false);
    if (!result.ok) {
      setError(result.fieldErrors?.logo ?? result.error);
      return;
    }
    toast.success(logo ? "Logo saved" : "Logo removed");
    startTransition(() => router.refresh());
  }

  function pick(file: File | undefined) {
    if (!file) return;
    if (!TYPES.includes(file.type)) return setError("Choose a PNG, JPEG or WebP image.");
    if (file.size > MAX_BYTES) return setError(`The image is ${Math.ceil(file.size / 1024)} KB; the most is 200 KB.`);
    const reader = new FileReader();
    reader.onload = () => void save(String(reader.result));
    reader.onerror = () => setError("Could not read the file.");
    reader.readAsDataURL(file);
  }

  return (
    <div className="space-y-3">
      <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-950">
        {current ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={current} alt="Club logo" className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-sm text-zinc-400">No logo</span>
        )}
      </div>
      {error && <p role="alert" className="text-xs font-medium text-red-600">{error}</p>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept={TYPES.join(",")} className="sr-only" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} aria-label="Choose a logo image" />
          <button type="button" disabled={pending} onClick={() => input.current?.click()} className={buttonClass("secondary", "sm")}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImageUp className="h-4 w-4" aria-hidden />} {current ? "Replace" : "Upload"}
          </button>
          {current && (
            <button type="button" disabled={pending} onClick={() => void save("")} className={buttonClass("ghost", "sm")}>
              <Trash2 className="h-4 w-4" aria-hidden /> Remove
            </button>
          )}
        </div>
      )}
      <p className="text-xs text-zinc-500">PNG, JPEG or WebP, at most 200 KB. Shown on member pages, invoices and reports.</p>
    </div>
  );
}
