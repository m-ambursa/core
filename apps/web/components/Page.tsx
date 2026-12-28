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
  // Breadcrumb trail.
  const trail = crumbs ?? [{ label: typeof title === 'string' ? title : 'Ledger' }];
  return (
    <>
      {/* Top bar. */}
      <Topbar crumbs={trail} />
      <main className="content" id="main">
        {/* Heading, with any label, subtitle and buttons. */}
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
        {/* The page itself. */}
        {children}
      </main>
    </>
  );
}
