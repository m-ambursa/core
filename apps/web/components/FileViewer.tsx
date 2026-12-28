'use client';
import { useCallback, useEffect, useState } from 'react';

// A file being shown.
interface Shown {
  // File name, used as the heading.
  name: string;
  // Temporary address of the downloaded file.
  src?: string;
  // The file itself, for sharing.
  file?: File;
  // Why it could not be opened.
  error?: string;
}

/**
 * Opened from an iPhone or iPad home screen, the app has no browser buttons, so a PDF takes over the
 * screen with no way back. There, files are shown in this panel instead, with a Back button.
 * Everywhere else links behave as usual.
 */
export function FileViewer() {
  // The file on screen, or nothing.
  const [shown, setShown] = useState<Shown | null>(null);

  // close: put the page back.
  const close = useCallback(() => setShown(null), []);

  // open: download a file and show it.
  const open = useCallback(async (url: string) => {
    // Show the panel while it downloads.
    setShown({ name: 'Opening…' });
    try {
      // The sign-in cookie goes with it.
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`The file could not be opened (${res.status}).`);
      const blob = await res.blob();
      // The server suggests a file name.
      const name = /filename="?([^";]+)/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'file';
      const file = new File([blob], name, { type: blob.type });
      setShown({ name, file, src: URL.createObjectURL(blob) });
    } catch (e) {
      setShown({ name: 'File', error: (e as Error).message });
    }
  }, []);

  // Catch taps on file links before the browser follows them.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      // Only Safari's home-screen mode sets this.
      if (!(navigator as Navigator & { standalone?: boolean }).standalone) return;
      // The link that was tapped, if any.
      const link = (e.target as Element).closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link) return;
      const url = new URL(link.href);
      // Files all come from our own /api address.
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return;
      e.preventDefault();
      void open(url.pathname + url.search);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [open]);

  // Free the downloaded copy when the panel changes or closes.
  useEffect(() => {
    const src = shown?.src;
    return () => {
      if (src) URL.revokeObjectURL(src);
    };
  }, [shown?.src]);

  if (!shown) return null;
  // Can this phone share the file?
  const canShare = !!shown.file && !!navigator.canShare?.({ files: [shown.file] });

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={shown.name}>
      {/* Back, the name, and share. */}
      <div className="viewer-bar">
        <button className="btn" onClick={close}>
          ← Back
        </button>
        <strong>{shown.name}</strong>
        {canShare && (
          <button
            className="btn primary"
            // Closing the share sheet without choosing is not an error.
            onClick={() => void navigator.share({ files: [shown.file!] }).catch(() => undefined)}
          >
            Share
          </button>
        )}
      </div>
      {/* The file. */}
      {shown.error ? (
        <p className="viewer-note">{shown.error}</p>
      ) : !shown.src ? (
        <p className="viewer-note">Loading…</p>
      ) : shown.file!.type.startsWith('image/') ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="viewer-image" src={shown.src} alt={shown.name} />
      ) : shown.file!.type === 'application/pdf' ? (
        <>
          <iframe className="viewer-frame" src={shown.src} title={shown.name} />
          {/* iPhones preview only the first page here. */}
          <p className="viewer-note">Tap Share to save, send or see every page.</p>
        </>
      ) : (
        <p className="viewer-note">This file cannot be shown here. Tap Share to save it.</p>
      )}
    </div>
  );
}
