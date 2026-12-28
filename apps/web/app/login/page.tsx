'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { SignedIn, SignInPopup } from '@/components/SignIn';
import { homeFor, Role } from '@/lib/roles';

// LoginArt: the drawing beside the sign-in box.
function LoginArt() {
  // Monochrome isometric ledger blocks.
  // block: draw one block.
  const block = (x: number, y: number, h: number, k: number) => (
    <g key={k} transform={`translate(${x} ${y})`}>
      <path d={`M0 ${-h} L40 ${-h - 20} L80 ${-h} L40 ${-h + 20}Z`} fill="#3A3A3A" />
      <path d={`M0 ${-h} L40 ${-h + 20} L40 20 L0 0Z`} fill="#262626" />
      <path d={`M80 ${-h} L40 ${-h + 20} L40 20 L80 0Z`} fill="#0E0E0E" />
      <path
        d={`M0 ${-h} L40 ${-h - 20} L80 ${-h} L40 ${-h + 20}Z M0 ${-h} V0 L40 20 L80 0 V${-h} M40 ${-h + 20} V20`}
        fill="none"
        stroke="#5C5C5C"
        strokeWidth="1"
      />
    </g>
  );
  return (
    <svg viewBox="0 0 420 260" width="100%" style={{ maxWidth: 460 }} aria-hidden>
      {/* Floor lines. */}
      <g stroke="#262626" strokeWidth="1">
        {Array.from({ length: 9 }).map((_, i) => (
          <path key={`a${i}`} d={`M${i * 50 - 40} 260 L${i * 50 + 160} 160`} />
        ))}
        {Array.from({ length: 9 }).map((_, i) => (
          <path key={`b${i}`} d={`M${i * 50 + 20} 260 L${i * 50 - 180} 160`} />
        ))}
      </g>
      {/* The four blocks. */}
      {[
        [60, 210, 40],
        [140, 230, 90],
        [220, 210, 140],
        [300, 190, 70],
      ].map(([x, y, h], i) => block(x, y, h, i))}
    </svg>
  );
}

// Popup: the sign-in box.
function Popup() {
  const params = useSearchParams();
  // done: where to go after signing in.
  const done = (r: SignedIn) => {
    const next = params.get('next');
    // Only follow addresses inside this app.
    const safe = next && next.startsWith('/') && !next.startsWith('//') ? next : null;
    // Two-step setup comes first if required.
    window.location.href = r.mustEnrolTotp
      ? '/settings/account?enrol=1'
      : (safe ?? homeFor(r.user.role as Role));
  };
  return (
    <SignInPopup
      title="Sign in"
      sub="Use your NexCove work account."
      onDone={done}
      foot="Forgotten your password? Ask the Founder to reset it from Team & Permissions."
    />
  );
}

// The sign-in page.
export default function LoginPage() {
  return (
    <main className="signin-stage">
      <div className="signin-art">
        <LoginArt />
      </div>
      <Suspense fallback={null}>
        <Popup />
      </Suspense>
      <p className="eyebrow">Internal system · access is logged</p>
    </main>
  );
}
