import { isValidTimeZone } from "@/lib/time";

function readTimeZone(): string {
  const value = process.env.CLINIC_TIMEZONE || "Asia/Kolkata";
  if (!isValidTimeZone(value)) {
    throw new Error(`CLINIC_TIMEZONE "${value}" is not a valid IANA timezone`);
  }
  return value;
}

/** Default IANA timezone for new clubs and for screens not tied to one club. */
export const CLINIC_TIMEZONE = readTimeZone();

/** Locale used for user-facing date formatting. */
export const APP_LOCALE = process.env.APP_LOCALE || "en-IN";

/** Country calling code assumed for 10-digit mobile numbers. */
export const DEFAULT_COUNTRY_CODE = (process.env.DEFAULT_COUNTRY_CODE || "91").replace(/\D/g, "") || "91";
