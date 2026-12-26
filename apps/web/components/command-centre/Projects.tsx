'use client';
import { veil } from '@/lib/amounts';
import { money, n, pct } from '@/lib/format';
import { orMissing, day, EmptyNote, Tag } from './shared';
import type { MoneyData, Project } from './types';

/** Active projects from Notion, with contract value and margin from Ledger. */
export function Projects({
  rows,
  today,
  ledger,
}: {
  rows: Project[];
  today: string;
  ledger: MoneyData['projects'] | null;
}) {
  if (!rows.length) return <EmptyNote>No active projects.</EmptyNote>;
  return (
    <ul className="cc-list">
      {rows.map((p) => {
        const l = p.ledgerProject ? ledger?.find((x) => x.code === p.ledgerProject) : undefined;
        return (
          <li key={p.id} className="cc-row cc-project">
            <span className="grow">
              <strong>{orMissing(p.name)}</strong>
              <span className="cc-meta">{[p.client, p.status].filter(Boolean).join(' · ')}</span>
              <span className="cc-meta">
                Next: {veil(p.nextMilestone) ?? 'MISSING'}
                {p.blocker && (
                  <>
                    <br />
                    Blocker: {veil(p.blocker)}
                  </>
                )}
              </span>
              <span className="cc-meta">
                {l
                  ? `Contract ${money(l.contractValue, l.currency)} · margin ${l.marginPercent === null ? 'no revenue yet' : pct(n(l.marginPercent), 0)}`
                  : p.ledgerProject
                    ? `${p.ledgerProject} was not found in Ledger`
                    : 'Ledger project number MISSING'}
              </span>
            </span>
            <span className="cc-side">
              <Tag solid={p.health !== 'On track' && !!p.health}>{orMissing(p.health)}</Tag>
              <span className="cc-meta">
                {p.deadline
                  ? `${p.deadline < today ? 'Was due' : 'Due'} ${day(p.deadline, today)}`
                  : 'Deadline MISSING'}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
