'use client';
import { useState } from 'react';
import { post } from '@/lib/api';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorBox } from '@/components/ui';
import { when, day } from './shared';
import type { Block, NotifyData } from './types';

/** Connects one private Telegram chat and lists what is sent there. */
export function TelegramDialog({
  block,
  close,
  reload,
}: {
  block: Block<NotifyData>;
  close: () => void;
  reload: () => void;
}) {
  const toast = useToast();
  const [link, setLink] = useState<{ url: string; bot: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = async (path: string, ok?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ url: string; bot: string }>(`/command-centre/telegram/${path}`);
      if (path === 'start') setLink(r);
      if (ok) toast(ok);
      if (path !== 'start' && path !== 'test') {
        setLink(null);
        reload();
      }
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const d = block.ok ? block.data : null;
  return (
    <Modal title="Telegram notifications" onClose={close}>
      <div className="stack">
        {err && <ErrorBox message={err} />}
        {!d ? (
          <ErrorBox message={block.ok ? '' : block.error} onRetry={reload} />
        ) : !d.botReady ? (
          <p>
            <strong>Not set up yet.</strong> The Telegram bot token has to be added in Vercel first.
          </p>
        ) : d.connected ? (
          <>
            <p>
              <strong>Connected.</strong> You are told about decisions, due tasks and follow-ups, payments,
              overdue invoices, project risks and agent runs. Each one is sent once.
            </p>
            <dl className="cc-facts">
              <div>
                <dt>Last sent</dt>
                <dd>{when(d.lastSentAt) ?? 'Nothing yet'}</dd>
              </div>
              <div>
                <dt>Studio changes</dt>
                <dd>{d.instant ? 'Sent when Notion reports a change' : 'Once a day only'}</dd>
              </div>
              <div>
                <dt>Daily check</dt>
                <dd>{d.daily ? 'On, about 06:00' : 'Off'}</dd>
              </div>
              {d.lastError && (
                <div>
                  <dt>Last problem</dt>
                  <dd>
                    {d.lastError.slice(25)} ({when(d.lastError.slice(0, 24))})
                  </dd>
                </div>
              )}
            </dl>
            <div className="row">
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => act('test', 'Test message sent.')}
              >
                Send a test
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => act('disconnect', 'Telegram disconnected.')}
              >
                Disconnect
              </button>
            </div>
          </>
        ) : link ? (
          <>
            <p>
              1. Open the bot and press <strong>Start</strong>.
            </p>
            <a className="btn" href={link.url} target="_blank" rel="noreferrer noopener">
              Open @{link.bot}
            </a>
            <p>2. Come back here and finish.</p>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => act('finish', 'Telegram is connected.')}
            >
              {busy ? 'Checking…' : 'I pressed Start'}
            </button>
          </>
        ) : (
          <>
            <p>
              Connect your own Telegram. Only your chat gets the messages, and nothing can be approved from
              Telegram.
            </p>
            <button className="btn primary" disabled={busy} onClick={() => act('start')}>
              Connect Telegram
            </button>
          </>
        )}
        {d?.notionToken && (
          <div>
            <div className="label">Code from Notion</div>
            <p className="small muted">
              Paste this into Notion to confirm the connection, then save it in Vercel as
              NOTION_WEBHOOK_TOKEN.
            </p>
            <code className="cc-code">{d.notionToken}</code>
          </div>
        )}
        <p className="muted small">
          Messages contain request titles, invoice numbers and amounts. Client names from invoices are left
          out.
        </p>
      </div>
    </Modal>
  );
}
