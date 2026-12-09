import "server-only";

// Nutrition report PDF on the club letterhead: results with categories and
// normal ranges, change since the last and first assessment, small progress
// charts, the coach's notes and the club's disclaimer.
import { rgb } from "pdf-lib";
import { formatDate } from "@/lib/format";
import { formatChange, type buildReport } from "@/features/nutrition/report-data";
import type { Category } from "@/features/nutrition/nutrition-rules";
import { ACCENT, Letter, MARGIN, MUTED, type Letterhead } from "./letter";

type Report = NonNullable<ReturnType<typeof buildReport>>;

const CATEGORY_COLOUR: Record<Category, ReturnType<typeof rgb>> = {
  low: rgb(0.01, 0.52, 0.78),
  normal: rgb(0.02, 0.59, 0.41),
  high: rgb(0.85, 0.47, 0.02),
  very_high: rgb(0.86, 0.15, 0.15),
  not_assessed: MUTED,
};

export type NutritionPdfInput = {
  report: Report;
  member: { name: string; code: string; age: number; sex: string };
  assessedOn: string;
  bmr: number | null;
  deviceModel: string | null;
  goals: string | null;
  observations: string | null;
  recommendations: string | null;
  nextAssessmentOn: string | null;
  disclaimer: string;
  reference: string;
};

export async function renderNutritionPdf(input: NutritionPdfInput, club: Letterhead, timezone: string): Promise<Uint8Array> {
  const { report } = input;
  const pdf = await Letter.create({ title: `Nutrition report ${input.member.code}`, author: club.name });
  pdf.letterhead(club);

  pdf.right(formatDate(input.assessedOn, timezone), pdf.y - 14, { size: 11, font: pdf.bold });
  pdf.right(report.isBaseline ? "Baseline assessment" : `Assessment ${report.number} of ${report.total}`, pdf.y - 28, { size: 9, color: MUTED });
  pdf.text("NUTRITION REPORT", { size: 16, font: pdf.bold, color: ACCENT, gap: 6 });
  pdf.text(input.member.name, { size: 11, font: pdf.bold });
  pdf.text(`Member ${input.member.code}   ·   ${input.member.age} years   ·   ${input.member.sex}${input.deviceModel ? `   ·   ${input.deviceModel}` : ""}`, { size: 9, color: MUTED });
  pdf.rule(16);

  // Headline numbers.
  const bmiRow = report.rows.find((r) => r.key === "bmi");
  const weightRow = report.rows.find((r) => r.key === "weightKg");
  const tiles = [
    { label: "Weight", value: weightRow ? `${weightRow.value} kg` : "-" },
    { label: "BMI", value: bmiRow ? String(bmiRow.value) : "-" },
    { label: "BMR estimate", value: input.bmr ? `${input.bmr.toLocaleString("en-IN")} kcal` : "-" },
  ];
  const tileW = (pdf.contentWidth - 20) / 3;
  const tileTop = pdf.y;
  tiles.forEach((t, i) => {
    const x = MARGIN + i * (tileW + 10);
    pdf.page.drawRectangle({ x, y: tileTop - 46, width: tileW, height: 46, color: rgb(0.95, 0.97, 0.97), borderColor: rgb(0.86, 0.9, 0.9), borderWidth: 0.6 });
    pdf.page.drawText(pdf.safe(t.label), { x: x + 10, y: tileTop - 16, size: 8, font: pdf.regular, color: MUTED });
    pdf.page.drawText(pdf.safe(t.value), { x: x + 10, y: tileTop - 36, size: 14, font: pdf.bold });
  });
  pdf.y = tileTop - 62;

  // Results table.
  const cols = report.isBaseline ? [MARGIN, MARGIN + 150, MARGIN + 250, MARGIN + 340] : [MARGIN, MARGIN + 130, MARGIN + 210, MARGIN + 290, MARGIN + 380];
  const headers = report.isBaseline ? ["Measurement", "Result", "Category", "Normal range"] : ["Measurement", "Result", "Category", "Normal range", "Since last"];
  const sinceFirst = !report.isBaseline && report.baseline && report.previous?.id !== report.baseline.id;
  if (sinceFirst) headers.push("Since first");
  const headY = pdf.y - 9;
  headers.forEach((h, i) => pdf.page.drawText(h, { x: cols[i] ?? MARGIN + 450, y: headY, size: 8, font: pdf.bold, color: MUTED }));
  pdf.y -= 16;
  for (const r of report.rows) {
    pdf.ensure(18);
    const y = pdf.y - 10;
    pdf.page.drawText(pdf.safe(r.label), { x: cols[0], y, size: 9.5, font: pdf.regular });
    pdf.page.drawText(pdf.safe(`${r.value} ${r.unit}`), { x: cols[1], y, size: 9.5, font: pdf.bold });
    pdf.page.drawText(pdf.safe(r.categoryLabel), { x: cols[2], y, size: 9.5, font: pdf.bold, color: CATEGORY_COLOUR[r.category] });
    pdf.page.drawText(pdf.safe(r.normalRange || "-"), { x: cols[3], y, size: 9, font: pdf.regular, color: MUTED });
    if (!report.isBaseline) pdf.page.drawText(pdf.safe(formatChange(r.sincePrevious, r.unit)), { x: cols[4], y, size: 9, font: pdf.regular });
    if (sinceFirst) pdf.page.drawText(pdf.safe(formatChange(r.sinceBaseline, r.unit)), { x: MARGIN + 450, y, size: 9, font: pdf.regular });
    pdf.y -= 17;
  }
  pdf.rule(14);

  // Progress charts (two per row).
  if (report.trends.length) {
    pdf.text("Progress", { size: 11, font: pdf.bold, gap: 8 });
    const w = (pdf.contentWidth - 16) / 2;
    const h = 92;
    for (let i = 0; i < report.trends.length; i += 2) {
      pdf.ensure(h + 34);
      const top = pdf.y;
      report.trends.slice(i, i + 2).forEach((t, j) => drawTrend(pdf, t, MARGIN + j * (w + 16), top, w, h));
      pdf.y = top - h - 30;
    }
  }

  const notes = [
    ["Goals", input.goals],
    ["Observations", input.observations],
    ["Recommendations", input.recommendations],
  ].filter(([, v]) => v) as [string, string][];
  for (const [label, value] of notes) {
    pdf.ensure(40);
    pdf.text(label, { size: 10, font: pdf.bold, gap: 3 });
    pdf.text(value, { size: 9.5, gap: 3 });
    pdf.y -= 6;
  }
  if (input.nextAssessmentOn) {
    pdf.ensure(20);
    pdf.text(`Next assessment: ${formatDate(input.nextAssessmentOn, timezone)}`, { size: 9.5, font: pdf.bold, color: ACCENT });
  }
  pdf.y -= 8;
  pdf.rule(10);
  pdf.text(input.disclaimer, { size: 7.5, color: MUTED, gap: 2 });

  return pdf.finish(club.footerText, input.reference);
}

function drawTrend(pdf: Letter, t: Report["trends"][number], x: number, top: number, w: number, h: number) {
  const values = t.points.map((p) => p.value);
  const low = t.low === null ? null : Number(t.low);
  const high = t.high === null ? null : Number(t.high);
  const all = [...values, ...(low !== null ? [low] : []), ...(high !== null ? [high] : [])];
  let min = Math.min(...all);
  let max = Math.max(...all);
  const pad = (max - min || Math.abs(max) || 1) * 0.12;
  min -= pad;
  max += pad;
  const plotTop = top - 14;
  const plotBottom = top - h;
  const yOf = (v: number) => plotBottom + ((v - min) / (max - min)) * (plotTop - plotBottom);
  const xOf = (i: number) => x + 8 + (t.points.length === 1 ? 0 : (i / (t.points.length - 1)) * (w - 16));

  pdf.page.drawText(pdf.safe(`${t.label} (${t.unit})`), { x, y: top - 8, size: 8.5, font: pdf.bold });
  pdf.page.drawRectangle({ x, y: plotBottom, width: w, height: plotTop - plotBottom, borderColor: rgb(0.88, 0.89, 0.9), borderWidth: 0.6 });
  if (low !== null && high !== null) {
    const y1 = Math.max(plotBottom, yOf(low));
    const y2 = Math.min(plotTop, yOf(high));
    if (y2 > y1) pdf.page.drawRectangle({ x: x + 0.6, y: y1, width: w - 1.2, height: y2 - y1, color: rgb(0.86, 0.96, 0.91) });
  }
  for (let i = 1; i < t.points.length; i++) {
    pdf.page.drawLine({ start: { x: xOf(i - 1), y: yOf(t.points[i - 1].value) }, end: { x: xOf(i), y: yOf(t.points[i].value) }, thickness: 1.4, color: ACCENT });
  }
  t.points.forEach((p, i) => {
    pdf.page.drawCircle({ x: xOf(i), y: yOf(p.value), size: 2.2, color: ACCENT });
  });
  const first = t.points[0];
  const last = t.points[t.points.length - 1];
  pdf.page.drawText(pdf.safe(String(first.value)), { x: xOf(0), y: plotBottom - 10, size: 7, font: pdf.regular, color: MUTED });
  const lastText = pdf.safe(String(last.value));
  pdf.page.drawText(lastText, { x: xOf(t.points.length - 1) - pdf.bold.widthOfTextAtSize(lastText, 7), y: plotBottom - 10, size: 7, font: pdf.bold });
}
