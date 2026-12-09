// Short prefixes for member IDs and invoice numbers when a club sets none.

/** "gl-indiranagar" → "GLI", "nuva-anna-nagar" → "NUVAAN", "koramangala" → "KORAMA". */
export function shortClubPrefix(clubCode: string): string {
  const parts = clubCode.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0].slice(0, 6);
  return (parts[0].slice(0, 4) + parts.slice(1).map((p) => p[0]).join("")).slice(0, 6);
}
