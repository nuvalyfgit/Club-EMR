"use client";

// Bar charts in the design kit's style. Colours come from the panel accent
// (CSS variables), so a chart looks native in every panel and theme.
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Second and later series stay clear of all three panel accents (teal, green, ink).
const SERIES_COLOURS = ["var(--accent-solid)", "var(--color-amber-500)", "var(--color-sky-500)", "var(--color-rose-500)"];

/**
 * Axis ticks at round steps (0, 5,000, 10,000…, never 5,500 or 16,500): the
 * step is 1, 2, 2.5 or 5 times a power of ten, about four steps to the top.
 */
export function roundTicks(max: number): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
  const whole = step >= 1 ? step : 1;
  const ticks: number[] = [];
  for (let t = 0; t < max + whole; t += whole) ticks.push(Math.round(t));
  return ticks;
}

/** ₹5k, ₹1.5L: Indian short forms for an axis. Plain counts stay as they are. */
function axisLabel(value: number, prefix: string): string {
  if (!prefix) return value.toLocaleString("en-IN");
  return `${prefix}${new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
}

export function BarChartPanel({
  data,
  xKey,
  bars,
  height = 260,
  stacked = false,
  valuePrefix = "",
}: {
  /** null = no bar (e.g. a hidden small count), not zero. */
  data: Record<string, string | number | null>[];
  xKey: string;
  bars: { key: string; label: string }[];
  height?: number;
  stacked?: boolean;
  valuePrefix?: string;
}) {
  if (data.length === 0) {
    return <p className="py-10 text-center text-sm text-zinc-500">Nothing in these dates yet.</p>;
  }
  const max = Math.max(
    0,
    ...data.map((row) => (stacked ? bars.reduce((sum, b) => sum + Number(row[b.key] ?? 0), 0) : Math.max(...bars.map((b) => Number(row[b.key] ?? 0))))),
  );
  const ticks = roundTicks(max);
  return (
    <div style={{ height }} className="w-full text-xs">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
          <XAxis dataKey={xKey} tickLine={false} axisLine={false} tick={{ fill: "currentColor", opacity: 0.6 }} minTickGap={12} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: "currentColor", opacity: 0.6 }} allowDecimals={false} ticks={ticks} domain={[0, ticks[ticks.length - 1]]} tickFormatter={(v: number) => axisLabel(v, valuePrefix)} width={valuePrefix ? 52 : 40} />
          <Tooltip
            cursor={{ fill: "currentColor", opacity: 0.05 }}
            contentStyle={{ borderRadius: 12, border: "1px solid rgb(228 228 231)", fontSize: 12 }}
            formatter={(value) => (value === null || value === undefined ? "hidden" : `${valuePrefix}${typeof value === "number" ? value.toLocaleString("en-IN") : value}`)}
          />
          {bars.length > 1 && <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />}
          {bars.map((bar, i) => (
            <Bar
              key={bar.key}
              dataKey={bar.key}
              name={bar.label}
              stackId={stacked ? "stack" : undefined}
              fill={SERIES_COLOURS[i % SERIES_COLOURS.length]}
              radius={stacked && i < bars.length - 1 ? 0 : [6, 6, 0, 0]}
              maxBarSize={36}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-10-28" → "28 Oct": short enough for a phone-width axis. Other labels pass through. */
function shortDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : String(value);
}

/** One value over time, with its reference range as a band behind the line. */
export function TrendChart({ data, label, unit, low, high, height = 200 }: { data: { date: string; value: number }[]; label: string; unit: string | null; low: number | null; high: number | null; height?: number }) {
  const values = [...data.map((d) => d.value), ...(low !== null ? [low] : []), ...(high !== null ? [high] : [])];
  const spread = Math.max(...values) - Math.min(...values) || Math.abs(values[0]) || 1;
  // Round the ends so the axis reads 80, 82, 84 rather than 80.48, 82.48.
  const step = spread >= 5 ? 1 : 0.1;
  const domain: [number, number] = [Math.floor((Math.min(...values) - spread * 0.1) / step) * step, Math.ceil((Math.max(...values) + spread * 0.1) / step) * step];
  return (
    <div style={{ height }} className="w-full text-xs">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          {low !== null && high !== null && <ReferenceArea y1={low} y2={high} fill="var(--color-emerald-500)" fillOpacity={0.1} stroke="none" />}
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
          <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "currentColor", opacity: 0.6 }} tickFormatter={shortDate} tickMargin={8} minTickGap={24} />
          <YAxis domain={domain} allowDecimals={step < 1} tickCount={5} tickLine={false} axisLine={false} tick={{ fill: "currentColor", opacity: 0.6 }} tickFormatter={(v: number) => String(Math.round(v * 10) / 10)} width={44} />
          <Tooltip
            cursor={{ stroke: "currentColor", strokeOpacity: 0.2 }}
            contentStyle={{ borderRadius: 12, border: "1px solid rgb(228 228 231)", fontSize: 12 }}
            labelFormatter={(value) => shortDate(String(value))}
            formatter={(value) => [`${value}${unit ? ` ${unit}` : ""}`, label]}
          />
          <Line type="monotone" dataKey="value" name={label} stroke="var(--accent-solid)" strokeWidth={2} dot={{ r: 4, fill: "var(--accent-solid)", strokeWidth: 2, stroke: "var(--background, white)" }} activeDot={{ r: 5 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
