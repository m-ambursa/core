import { useAmountsHidden, veil } from '@/lib/amounts';
import { dateTime } from '@/lib/format';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Audit log entries for one record, newest first. */
export function Activity({ items }: { items: any[] }) {
  useAmountsHidden();
  if (!items?.length) return <p className="muted small">No activity recorded yet.</p>;
  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {items.map((a) => (
        <li
          key={a.id}
          style={{ display: 'grid', gridTemplateColumns: '10px 1fr', gap: 10, padding: '6px 0' }}
        >
          <span
            style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--obsidian)', marginTop: 6 }}
          />
          <div>
            <div>{veil(a.summary)}</div>
            <div className="muted small">
              {dateTime(a.createdAt)} · {a.userName}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
