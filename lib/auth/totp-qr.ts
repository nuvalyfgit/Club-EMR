import "server-only";

// The QR code an authenticator app scans to add the account. Drawn on the
// server as SVG and sent as a data URL, so no QR library ships to the browser
// and the page's image policy (img-src data:) already allows it.
import QRCode from "qrcode";

export async function otpauthQr(uri: string): Promise<string> {
  // Black on white with the standard 4-module quiet zone: phone cameras read
  // that reliably, in dark mode too. Level M tolerates a scuffed screen.
  const svg = await QRCode.toString(uri, { type: "svg", errorCorrectionLevel: "M", margin: 4, color: { dark: "#000000", light: "#ffffff" } });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
