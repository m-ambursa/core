'use client';
import { useState } from 'react';
import { post } from '@/lib/api';
import { date } from '@/lib/format';
import { useToast } from '@/components/Toast';
import { orMissing, day, EmptyNote, Tag } from './shared';
import type { Task } from './types';

/** The founder's own tasks. Work given to agents is left out. */
export function Tasks({ rows, today, reload }: { rows: Task[]; today: string; reload: () => void }) {
  // Messages.
  const toast = useToast();
  // Ticked just now.
  const [done, setDone] = useState<string[]>([]);
  // Showing all or only due.
  const [all, setAll] = useState(false);
  // Not the agents' tasks.
  const mine = rows.filter((t) => t.assignee !== 'Agent');
  // Due today or late.
  const due = mine.filter((t) => t.due && t.due <= today);
  // What to show.
  const list = all ? mine : due;
  // set: tick or untick.
  const set = async (t: Task, v: boolean) => {
    // Show it at once,
    setDone((x) => (v ? [...x, t.id] : x.filter((i) => i !== t.id)));
    try {
      // then save.
      await post(`/command-centre/tasks/${t.id}`, { done: v });
      toast(v ? 'Task done.' : 'Task reopened.');
      if (!v) reload();
    } catch (e) {
      // Failed: undo.
      setDone((x) => (v ? x.filter((i) => i !== t.id) : [...x, t.id]));
      toast((e as Error).message, 'bad');
    }
  };
  return (
    <>
      {/* Nothing to show, */}
      {!list.length ? (
        <EmptyNote>{all ? 'No open tasks.' : 'Nothing is due today.'}</EmptyNote>
      ) : (
        // or the list.
        <ul className="cc-list">
          {list.map((t) => {
            const off = done.includes(t.id);
            return (
              <li key={t.id}>
                <label className="cc-row cc-task" data-done={off || undefined}>
                  {/* Tick box. */}
                  <input type="checkbox" checked={off} onChange={(e) => set(t, e.target.checked)} />
                  <span className="grow">
                    {/* Title and details. */}
                    <strong>{orMissing(t.title)}</strong>
                    {(t.priority || t.status === 'Waiting' || t.assignee === 'Freelancer') && (
                      <span className="cc-meta">
                        {[
                          t.priority && `${t.priority} priority`,
                          t.status === 'Waiting' && 'Waiting',
                          t.assignee === 'Freelancer' && 'Freelancer',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </span>
                  {/* Due date. */}
                  {t.due ? (
                    <Tag solid={t.due < today}>
                      {t.due < today ? `Late · ${date(t.due)}` : day(t.due, today)}
                    </Tag>
                  ) : (
                    <Tag>No date</Tag>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {/* Show all or fewer. */}
      {mine.length > due.length && (
        <button className="cc-more" onClick={() => setAll(!all)}>
          {all ? 'Show only what is due' : `Show all ${mine.length} open tasks`}
        </button>
      )}
    </>
  );
}
