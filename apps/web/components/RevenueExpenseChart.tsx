'use client';
import { useEffect, useRef, useState } from 'react';
import { compact, money, n, Num } from '@/lib/format';

export interface SeriesPoint {
  month: string;
  label: string;
  revenue: Num;
  expenses: Num;
}

/**
 * 12-month paired bars: revenue (Obsidian) vs expenses (muted). Hand-drawn SVG drawn at the
 * container's real width, so text stays readable on phones. Tap or hover a month to read its values.
 */
export function RevenueExpenseChart({ series, height }: { series: SeriesPoint[]; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(720);
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const narrow = W < 520;
  const H = height ?? (narrow ? 200 : 240);
  const pad = { l: narrow ? 56 : 64, r: 4, t: 12, b: 26 };
  const max = Math.max(1, ...series.flatMap((s) => [n(s.revenue), n(s.expenses)]));
  const nice = (() => {
    const p = Math.pow(10, Math.floor(Math.log10(max)));
    const m = max / p;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  })();
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const slot = plotW / Math.max(series.length, 1);
  const bw = Math.max(3, Math.min(16, slot * 0.34));
  const y = (v: number) => pad.t + plotH - (Math.max(0, v) / nice) * plotH;
  const ticks = (narrow ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((f) => f * nice);
  const everyOther = slot < 34;
  const active = sel ?? (series.length ? series.length - 1 : null);
  const cur = active != null ? series[active] : null;

  return (
    <figure style={{ margin: 0 }} ref={box}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        role="img"
        aria-label="Revenue and expenses by month for the last 12 months"
        onMouseLeave={() => setSel(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#E4E4DF" strokeWidth={1} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#6B6B66">
              {compact(t)}
            </text>
          </g>
        ))}
        {series.map((s, i) => {
          const cx = pad.l + slot * i + slot / 2;
          const rv = n(s.revenue);
          const ex = n(s.expenses);
          const on = i === active;
          const dim = sel != null && !on;
          return (
            <g
              key={s.month}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setSel(i)}
              onClick={() => setSel(i)}
            >
              {on && sel != null && (
                <rect x={pad.l + slot * i} y={pad.t} width={slot} height={plotH} fill="#F4F4F1" />
              )}
              <rect
                x={cx - bw - 1}
                y={y(rv)}
                width={bw}
                height={pad.t + plotH - y(rv)}
                fill="#171717"
                opacity={dim ? 0.45 : 1}
              />
              <rect
                x={cx + 1}
                y={y(ex)}
                width={bw}
                height={pad.t + plotH - y(ex)}
                fill="#B5B5AF"
                opacity={dim ? 0.45 : 1}
              />
              {(on ||
                !everyOther ||
                ((series.length - 1 - i) % 2 === 0 && Math.abs(i - (active ?? -9)) !== 1)) && (
                <text
                  x={cx}
                  y={H - 8}
                  textAnchor="middle"
                  fontSize={11}
                  fill={on ? '#171717' : '#6B6B66'}
                  fontWeight={on ? 600 : 400}
                >
                  {s.label}
                </text>
              )}
              {/* full-height hit area so a thumb can pick a month */}
              <rect x={pad.l + slot * i} y={0} width={slot} height={H} fill="transparent" />
            </g>
          );
        })}
        <line
          x1={pad.l}
          x2={W - pad.r}
          y1={pad.t + plotH}
          y2={pad.t + plotH}
          stroke="#171717"
          strokeWidth={1}
        />
      </svg>
      <figcaption className="chart-read mt8" aria-live="polite">
        {cur && (
          <>
            <strong>{cur.label}</strong>
            <span>
              <i style={{ background: '#171717' }} />
              Revenue <span className="num">{money(cur.revenue)}</span>
            </span>
            <span>
              <i style={{ background: '#B5B5AF' }} />
              Expenses <span className="num">{money(cur.expenses)}</span>
            </span>
          </>
        )}
      </figcaption>
    </figure>
  );
}
