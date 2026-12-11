// "Add to home screen" for a club's member page (XC-5): opens straight on the
// club's QR page with the club's name. Unknown or closed clubs get a 404.
import { clubByQr } from "@/features/member/member-session";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const club = await clubByQr(token);
  if (!club) return new Response("Not found", { status: 404 });
  const start = `/m/${encodeURIComponent(token)}`;
  const manifest = {
    name: club.name,
    short_name: club.name.length > 12 ? club.name.slice(0, 12).trim() : club.name,
    description: `Member check-in at ${club.name}`,
    id: start,
    start_url: start,
    scope: start,
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#0b7a78",
    icons: [
      { src: "/icon.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
