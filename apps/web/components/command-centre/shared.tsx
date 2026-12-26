'use client';
import { ReactNode } from 'react';
import { veil } from '@/lib/amounts';
import { date } from '@/lib/format';
import { Icon } from '@/components/Icon';
import { Skeleton } from '@/components/ui';
import type { Block } from './types';

export const STAGES = [
  'Researched',
  'Contacted',
  'Qualified',
  'Consultation',
  'Proposal',
  'Won',
  'Lost or later',
];

const MISSING = <span className="cc-missing">MISSING</span>;

export const orMissing = (v: ReactNode) => (v === null || v === undefined || v === '' ? MISSING : veil(v));

export const clock = (v: string | null) =>
  v
    ? new Date(v).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Africa/Lagos',
      })
    : '';

export const when = (v: string | null) =>
  !v
    ? null
    : v.length === 10
      ? date(v)
      : `${date(new Date(v).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }))}, ${clock(v)}`;

export const day = (d: string, today: string) => {
  const diff = Math.round((Date.parse(d) - Date.parse(today)) / 86_400_000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : date(d);
};

/** A block with its own time and its own error, so one failed source never hides or fakes the others. */
export function Panel<T>({
  title,
  block,
  loading,
  retry,
  children,
  actions,
  id,
  note,
}: {
  title: string;
  block?: Block<T>;
  loading: boolean;
  retry: () => void;
  children: (d: T) => ReactNode;
  actions?: ReactNode;
  id?: string;
  note?: ReactNode;
}) {
  return (
    <section className="card cc-panel" id={id} aria-label={title}>
      <div className="card-head">
        <div>
          <h2>{title}</h2>
          {block?.ok && (
            <div className="sub">
              {note ? <>{note} · </> : null}Updated {clock(block.updatedAt)}
            </div>
          )}
        </div>
        {actions && block?.ok && <div className="actions">{actions}</div>}
      </div>
      {!block ? (
        loading ? (
          <Skeleton rows={3} cols={2} />
        ) : null
      ) : block.ok ? (
        children(block.data)
      ) : (
        <div className="cc-fail" role="alert">
          <Icon name="alert" />
          <div className="grow">
            <strong>Not available</strong>
            <div className="muted">{block.error}</div>
          </div>
          <button className="btn sm" onClick={retry}>
            Try again
          </button>
        </div>
      )}
    </section>
  );
}

export const EmptyNote = ({ children }: { children: ReactNode }) => <p className="cc-none">{children}</p>;

export const Tag = ({ solid, children }: { solid?: boolean; children: ReactNode }) => (
  <span className={`cc-tag${solid ? ' solid' : ''}`}>{children}</span>
);
