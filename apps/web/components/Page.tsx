'use client';
import { ReactNode } from 'react';
import { Crumb, Topbar } from './Topbar';

/** The frame of every signed-in page: top bar, title, actions and content. */
export function Page({
  title,
  sub,
  crumbs,
  actions,
  children,
  eyebrow,
}: {
  title: ReactNode;
  sub?: ReactNode;
  crumbs?: Crumb[];
  actions?: ReactNode;
  children: ReactNode;
  eyebrow?: string;
}) {
  const trail = crumbs ?? [{ label: typeof title === 'string' ? title : 'Ledger' }];
  return (
    <>
      <Topbar crumbs={trail} />
      <main className="content" id="main">
        <div className="page-head">
          <div>
            {eyebrow && (
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                {eyebrow}
              </div>
            )}
            <h1>{title}</h1>
            {sub && <div className="sub">{sub}</div>}
          </div>
          {actions && <div className="actions">{actions}</div>}
        </div>
        {children}
      </main>
    </>
  );
}
