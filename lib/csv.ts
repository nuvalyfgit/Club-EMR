// CSV exports: one helper for every panel, so files open the same way in
// Excel and Google Sheets (UTF-8 with BOM, CRLF line ends, quoted cells) and a
// cell starting with = + - @ cannot run as a formula (CSV injection).

export type CsvColumn<T> = { header: string; value: (row: T) => string | number | boolean | null | undefined | Date };

/** Most rows one export returns; larger exports are cut and say so in the last row. */
export const CSV_MAX_ROWS = 50_000;

function cell(value: string | number | boolean | null | undefined | Date): string {
  if (value === null || value === undefined) return "";
  let text = value instanceof Date ? value.toISOString() : String(value);
  // Neutralise spreadsheet formulas. Plain negative numbers stay numbers.
  if (/^[=+\-@\t\r]/.test(text) && !/^-\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv<T>(columns: CsvColumn<T>[], rows: T[]): string {
  const lines = [columns.map((c) => cell(c.header)).join(",")];
  for (const row of rows.slice(0, CSV_MAX_ROWS)) lines.push(columns.map((c) => cell(c.value(row))).join(","));
  if (rows.length > CSV_MAX_ROWS) lines.push(cell(`Cut at ${CSV_MAX_ROWS} rows. Narrow the dates and export again.`));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** A file name safe for Content-Disposition: letters, digits, dot, dash, underscore. */
export function csvFileName(...parts: string[]): string {
  return `${parts.filter(Boolean).join("-").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120)}.csv`;
}

export function csvResponse(fileName: string, csv: string): Response {
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
