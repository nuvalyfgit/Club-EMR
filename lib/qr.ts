import "server-only";

// QR codes as data: URLs (the CSP allows data: images) or SVG text.
import QRCode from "qrcode";

export async function qrDataUrl(text: string, size = 480): Promise<string> {
  return QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 1, width: size, color: { dark: "#18181b", light: "#ffffff" } });
}

export async function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#18181b", light: "#ffffff" } });
}
