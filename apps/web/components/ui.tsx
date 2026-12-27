'use client';
// Small building blocks used on every page: status chips, number tiles, cards, fields and empty states.
import { ReactNode, useId } from 'react';
import { change as fmtChange, money, n, Num } from '@/lib/format';
import { amountsHidden, veil } from '@/lib/amounts';
import { Icon } from './Icon';

export type Tone = 'ok' | 'info' | 'warn' | 'bad' | 'neutral';

export function Chip({
  tone = 'neutral',
  children,
  plain,
}: {
  tone?: Tone;
  children: ReactNode;
  plain?: boolean;
}) {
  return <span className={`chip ${tone}${plain ? ' plain' : ''}`}>{children}</span>;
}

const INVOICE: Record<string, [Tone, string]> = {
  DRAFT: ['neutral', 'Draft'],
  ISSUED: ['info', 'Issued'],
  PARTIALLY_PAID: ['info', 'Part-paid'],
  PAID: ['ok', 'Paid'],
  VOID: ['neutral', 'Void'],
};
export function InvoiceChip({ status, overdueDays }: { status: string; overdueDays?: number }) {
  if ((status === 'ISSUED' || status === 'PARTIALLY_PAID') && overdueDays && overdueDays > 0)
    return <Chip tone="bad">Overdue {overdueDays}d</Chip>;
  const [tone, label] = INVOICE[status] ?? ['neutral', status];
  return <Chip tone={tone}>{label}</Chip>;
}

const QUOTE: Record<string, [Tone, string]> = {
  DRAFT: ['neutral', 'Draft'],
  SENT: ['info', 'Sent'],
  ACCEPTED: ['ok', 'Accepted'],
  REJECTED: ['bad', 'Rejected'],
  EXPIRED: ['warn', 'Expired'],
  CONVERTED: ['ok', 'Converted'],
};
export function QuoteChip({ status }: { status: string }) {
  const [tone, label] = QUOTE[status] ?? ['neutral', status];
  return <Chip tone={tone}>{label}</Chip>;
}

const EXPENSE: Record<string, [Tone, string]> = {
  DRAFT: ['neutral', 'Draft'],
  PENDING_APPROVAL: ['warn', 'Awaiting approval'],
  APPROVED: ['info', 'Approved, unpaid'],
  REJECTED: ['bad', 'Rejected'],
  PAID: ['ok', 'Paid'],
};
export function ExpenseChip({ status }: { status: string }) {
  const [tone, label] = EXPENSE[status] ?? ['neutral', status];
  return <Chip tone={tone}>{label}</Chip>;
}

export function MatchChip({ status, inSuspense }: { status: string; inSuspense?: boolean }) {
  if (status === 'MATCHED') return <Chip tone="ok">Matched</Chip>;
  if (status === 'EXCLUDED') return <Chip tone="neutral">Excluded</Chip>;
  return <Chip tone="warn">{inSuspense ? 'Unmatched · suspense' : 'Unmatched'}</Chip>;
}

export function PaymentChip({ status }: { status: string }) {
  const map: Record<string, [Tone, string]> = {
    SUCCESSFUL: ['ok', 'Successful'],
    PENDING: ['info', 'Pending'],
    FAILED: ['bad', 'Failed'],
    REFUNDED: ['neutral', 'Refunded'],
    PENDING_VERIFICATION: ['warn', 'To be verified'],
  };
  const [tone, label] = map[status] ?? ['neutral', status];
  return <Chip tone={tone}>{label}</Chip>;
}

export function ApprovalChip({ status }: { status: string }) {
  const map: Record<string, [Tone, string]> = {
    PENDING: ['warn', 'Pending'],
    APPROVED: ['ok', 'Approved'],
    REJECTED: ['bad', 'Rejected'],
  };
  const [tone, label] = map[status] ?? ['neutral', status];
  return <Chip tone={tone}>{label}</Chip>;
}

export function Delta({ value, invert }: { value: number | null | undefined; invert?: boolean }) {
  if (value === null || value === undefined) return <span className="muted">no comparison</span>;
  const good = invert ? value < 0 : value > 0;
  return <span className={value === 0 ? 'muted' : good ? 'delta-up' : 'delta-down'}>{fmtChange(value)}</span>;
}

export function Kpi({
  label,
  value,
  foot,
  dark,
  loading,
}: {
  label: string;
  value: ReactNode;
  foot?: ReactNode;
  dark?: boolean;
  loading?: boolean;
}) {
  return (
    <div className={`kpi${dark ? ' dark' : ''}`}>
      <span className="label">{label}</span>
      {loading ? (
        <div className="skeleton" style={{ height: 28, width: '70%' }} />
      ) : (
        <span className="value">{value}</span>
      )}
      {foot && !loading && <span className="foot">{foot}</span>}
    </div>
  );
}

export function Bar({
  value,
  max,
  color,
  thin,
  label,
}: {
  value: Num;
  max: Num;
  color?: string;
  thin?: boolean;
  label?: string;
}) {
  const p = n(max) > 0 ? Math.min(100, Math.max(0, (n(value) / n(max)) * 100)) : 0;
  return (
    <div
      className={`bar${thin ? ' thin' : ''}`}
      role="progressbar"
      aria-valuenow={Math.round(p)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <span style={{ width: `${p}%`, background: color }} />
    </div>
  );
}

export function Skeleton({ rows = 5, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="card-body" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          style={{
            display: 'grid',
            gridTemplateColumns: `2fr repeat(${cols - 1}, 1fr)`,
            gap: 16,
            padding: '10px 0',
            borderBottom: '1px solid var(--line)',
          }}
        >
          {Array.from({ length: cols }).map((__, c) => (
            <div key={c} className="skeleton" style={{ width: c === 0 ? '80%' : '60%' }} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyArt() {
  // Faceted isometric block in the studio's monochrome style.
  return (
    <svg width="72" height="64" viewBox="0 0 72 64" aria-hidden>
      <path d="M36 4 66 20 36 36 6 20Z" fill="#E4E4DF" />
      <path d="M6 20 36 36v24L6 44Z" fill="#A6A6A6" />
      <path d="M66 20 36 36v24l30-16Z" fill="#5C5C5C" />
      <path
        d="M36 4 66 20 36 36 6 20Z M6 20v24l30 16 30-16V20"
        fill="none"
        stroke="#171717"
        strokeWidth="1.2"
      />
    </svg>
  );
}

export function Empty({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <EmptyArt />
      <p>{title}</p>
      {action}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="alert bad" role="alert">
      <Icon name="alert" />
      <div className="grow">{veil(message)}</div>
      {onRetry && (
        <button className="btn sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: (id: string) => ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <span className="err">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function Money({
  v,
  currency = 'NGN',
  ngn,
  rate,
}: {
  v: Num;
  currency?: string;
  ngn?: Num;
  rate?: Num;
}) {
  return (
    <span className="nowrap">
      {money(v, currency)}
      {currency !== 'NGN' && ngn !== undefined && (
        <span className="sub" style={{ display: 'block', fontSize: 11, color: 'var(--muted)' }}>
          {money(ngn)}
          {rate && !amountsHidden() ? ` @ ${n(rate).toLocaleString('en-GB')}` : ''}
        </span>
      )}
    </span>
  );
}

export function Card({
  title,
  sub,
  actions,
  children,
  pad = true,
  className,
  id,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  pad?: boolean;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`card ${className ?? ''}`}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {sub && <div className="sub">{sub}</div>}
          </div>
          {actions && <div className="actions">{actions}</div>}
        </div>
      )}
      {pad ? <div className="card-body">{children}</div> : children}
    </section>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string; count?: number }[];
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}>
          {t.label}
          {t.count !== undefined && <span className="count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
