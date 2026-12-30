import { useState } from "react";

import type { MonthlyPoint } from "../api/reporting";

const full = (value: number) => `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Short Indian money for axis labels: ₹1.2 Cr, ₹45 L, ₹12 K. */
function shortMoney(value: number): string {
  const trim = (n: number) => String(Number(n.toFixed(2)));
  if (value >= 1e7) return `₹${trim(value / 1e7)} Cr`;
  if (value >= 1e5) return `₹${trim(value / 1e5)} L`;
  if (value >= 1e3) return `₹${trim(value / 1e3)} K`;
  return `₹${trim(value)}`;
}
/** A round axis maximum so the grid lines fall on tidy numbers. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value) ?? 10;
  return step * power;
}
const monthName = (value: string) => new Date(`${value}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });

/** Billed against collected, one pair of bars per month, drawn as SVG (no chart library). */
export function BillingChart({ series }: { series: MonthlyPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 400, height = 250, left = 52, right = 8, top = 14, bottom = 26;
  const plotW = width - left - right, plotH = height - top - bottom;
  const peak = niceMax(Math.max(0, ...series.flatMap((p) => [Number(p.billed), Number(p.collected)])));
  const y = (v: number) => top + plotH - (v / peak) * plotH;
  const slot = plotW / Math.max(1, series.length);
  const barW = Math.min(22, slot * 0.34);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * peak);
  const point = hover === null ? null : series[hover];
  return <div className="billing-chart">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Monthly billing versus collection" preserveAspectRatio="xMidYMid meet">
      {ticks.map((t) => <g key={t}><line x1={left} x2={width - right} y1={y(t)} y2={y(t)} className="bc-grid" /><text x={left - 6} y={y(t) + 3} textAnchor="end" className="bc-axis">{shortMoney(t)}</text></g>)}
      {series.map((p, i) => {
        const cx = left + slot * i + slot / 2;
        const billed = Number(p.billed), collected = Number(p.collected);
        return <g key={p.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className={hover === i ? "bc-active" : undefined}>
          <rect x={left + slot * i} y={top} width={slot} height={plotH} className="bc-hit" />
          <rect x={cx - barW - 1} y={y(billed)} width={barW} height={Math.max(0, top + plotH - y(billed))} rx={2} className="bc-billed" />
          <rect x={cx + 1} y={y(collected)} width={barW} height={Math.max(0, top + plotH - y(collected))} rx={2} className="bc-collected" />
          <text x={cx} y={height - 10} textAnchor="middle" className="bc-axis">{monthName(p.month)}</text>
        </g>;
      })}
    </svg>
    {point && <div className="bc-tip" role="status"><strong>{monthName(point.month)}</strong><span><i className="billed" />Billed {full(Number(point.billed))}</span><span><i className="collected" />Collected {full(Number(point.collected))}</span></div>}
  </div>;
}
