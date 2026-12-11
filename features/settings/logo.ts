// Club logo checks, shared by the upload form and the server. A logo is kept
// as a data: URL (PNG, JPEG or WebP) so member pages, invoices and PDFs can
// show it without file storage. The bytes are checked, not just the label.

export const LOGO_MAX_BYTES = 200 * 1024;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

function sniff(bytes: Uint8Array): (typeof LOGO_TYPES)[number] | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

function decodeBase64(data: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 !== 0) return null;
  const binary = typeof atob === "function" ? atob(data) : Buffer.from(data, "base64").toString("binary");
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** The clean data URL, or the reason it is refused. */
export function checkLogoDataUrl(value: string): { ok: true; dataUrl: string } | { ok: false; error: string } {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value.trim());
  if (!match) return { ok: false, error: "Choose a PNG, JPEG or WebP image." };
  const bytes = decodeBase64(match[2]);
  if (!bytes || bytes.length === 0) return { ok: false, error: "The image could not be read." };
  if (bytes.length > LOGO_MAX_BYTES) return { ok: false, error: `The image is ${Math.ceil(bytes.length / 1024)} KB. Use one of at most ${LOGO_MAX_BYTES / 1024} KB.` };
  const actual = sniff(bytes);
  if (!actual) return { ok: false, error: "That file is not a PNG, JPEG or WebP image." };
  // Re-labelled with the type the bytes really are.
  return { ok: true, dataUrl: `data:${actual};base64,${match[2]}` };
}
