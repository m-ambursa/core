'use client';
import { ReactNode } from 'react';
import { Icon } from './Icon';
import { Logo } from './Logo';

/** The frame of the client payment pages. */
export function PortalShell({
  children,
  billingEmail,
  invoiceNumber,
}: {
  children: ReactNode;
  billingEmail?: string;
  invoiceNumber?: string;
}) {
  return (
    <div className="portal">
      {/* Logo and "secure payment". */}
      <header className="portal-head">
        <div className="in">
          <Logo variant="dark" size={20} />
          <span className="small muted row secure">
            <Icon name="lock" size={14} />
            Secure payment{invoiceNumber && <span className="inv"> · {invoiceNumber}</span>}
          </span>
        </div>
      </header>
      {/* Page content. */}
      <main className="portal-main" id="main">
        {children}
      </main>
      {/* Reassurance and contact. */}
      <footer className="portal-foot">
        Card and bank payments are processed by licensed payment providers. NexCove never sees or stores your
        card details.
        {billingEmail && (
          <>
            {' '}
            Questions about this payment? Email{' '}
            <a className="link" href={`mailto:${billingEmail}`}>
              {billingEmail}
            </a>
            .
          </>
        )}
      </footer>
    </div>
  );
}

/** One large message on the payment pages, such as "paid" or "link not valid". */
// StateCard: the icon, title and text.
export function StateCard({
  icon,
  title,
  children,
  tone,
}: {
  icon: string;
  title: string;
  children?: ReactNode;
  tone?: 'ok' | 'bad' | 'warn' | 'info';
}) {
  return (
    <div className="card" style={{ maxWidth: 560, margin: '24px auto', padding: 32, textAlign: 'center' }}>
      {/* The round icon. */}
      <div
        style={{
          width: 56,
          height: 56,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          margin: '0 auto 16px',
          background: tone ? `var(--${tone}-bg)` : 'var(--porcelain)',
          color: tone ? `var(--${tone}-fg)` : 'var(--obsidian)',
        }}
      >
        <Icon name={icon} size={26} />
      </div>
      {/* Title and message. */}
      <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>{title}</h1>
      <div className="muted">{children}</div>
    </div>
  );
}
