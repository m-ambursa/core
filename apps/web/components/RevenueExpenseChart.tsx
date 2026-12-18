'use client';
import { compact, money, n, Num } from '@/lib/format';

export interface SeriesPoint { month: string; label: string; revenue: Num; expenses: Num }

/** 12-month paired bars: revenue (Obsidian) vs expenses (muted). Hand-drawn SVG. */
export function RevenueExpenseChart({ series, height = 240 }: { series: SeriesPoint[]; height?: number }) {
  const W = 720;
  const H = height;
  const pad = { l: 56, r: 8, t: 12, b: 28 };
  const max = Math.max(1, ...series.flatMap((s) => [n(s.revenue), n(s.expenses)]));
  const nice = (() => {
    const p = Math.pow(10, Math.floor(Math.log10(max)));
    const m = max / p;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  })();
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const slot = plotW / Math.max(series.length, 1);
  const bw = Math.min(16, slot * 0.32);
  const y = (v: number) => pad.t + plotH - (Math.max(0, v) / nice) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * nice);
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Revenue and expenses by month for the last 12 months">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#E4E4DF" strokeWidth={1} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={10} fill="#6B6B66">{compact(t)}</text>
          </g>
        ))}
        {series.map((s, i) => {
          const cx = pad.l + slot * i + slot / 2;
          const rv = n(s.revenue);
          const ex = n(s.expenses);
          return (
            <g key={s.month}>
              <rect x={cx - bw - 1} y={y(rv)} width={bw} height={pad.t + plotH - y(rv)} fill="#171717"><title>{`${s.label}: revenue ${money(rv)}`}</title></rect>
              <rect x={cx + 1} y={y(ex)} width={bw} height={pad.t + plotH - y(ex)} fill="#B5B5AF"><title>{`${s.label}: expenses ${money(ex)}`}</title></rect>
              <text x={cx} y={H - 8} textAnchor="middle" fontSize={10} fill="#6B6B66">{s.label}</text>
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={pad.t + plotH} y2={pad.t + plotH} stroke="#171717" strokeWidth={1} />
      </svg>
      <figcaption className="legend mt8"><span><i style={{ background: '#171717' }} />Revenue</span><span><i style={{ background: '#B5B5AF' }} />Expenses</span></figcaption>
    </figure>
  );
}
