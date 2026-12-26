'use client';
import { createContext, ReactNode, useCallback, useContext, useState } from 'react';
import { veil } from '@/lib/amounts';
import { Icon } from './Icon';

type Toast = { id: number; message: string; tone: 'ok' | 'bad' };
const Ctx = createContext<(message: string, tone?: 'ok' | 'bad') => void>(() => undefined);

/** Short messages at the bottom of the screen after an action. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((message: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, message, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === 'bad' ? 7000 : 4000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast${t.tone === 'bad' ? ' bad' : ''}`}>
            <Icon name={t.tone === 'bad' ? 'alert' : 'check'} />
            <span>{veil(t.message)}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
