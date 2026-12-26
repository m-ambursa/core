'use client';
import { useSyncExternalStore } from 'react';

/**
 * Hide money figures on this device, for example when someone can see the screen. It only changes what is shown:
 * nothing sent to the server changes. It works inside the signed-in app only, never on the client payment pages.
 */
const KEY = 'nc.amounts.hidden';
export const MASK = '••••';
let inApp = false;
let hidden = false;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const read = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return hidden;
  }
};

/** Called by the app layout: reads the saved choice and follows changes made in other tabs. */
export function startAmounts() {
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) {
      hidden = read();
      tell();
    }
  };
  inApp = true;
  hidden = read();
  tell();
  window.addEventListener('storage', onStorage);
  return () => {
    inApp = false;
    tell();
    window.removeEventListener('storage', onStorage);
  };
}

export const amountsHidden = () => inApp && hidden;

export function setAmountsHidden(v: boolean) {
  hidden = v;
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* private mode: lasts until the page closes */
  }
  tell();
}

/** Also makes the calling component draw again when the choice changes. */
export function useAmountsHidden() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    amountsHidden,
    () => false,
  );
}

const CODE = '₦|\\$|£|€|\\b(?:NGN|USD|GBP|EUR|N(?=\\d))';
const IN_TEXT = new RegExp(
  `(${CODE})\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|m|bn?|thousand|million|billion)\\b)?|\\b\\d[\\d,]*(?:\\.\\d+)?\\s?(?:(?:k|m|thousand|million|billion)\\s)?(naira|dollars|pounds|euros|NGN|USD|GBP|EUR)\\b`,
  'gi',
);
/** Hides amounts written inside a sentence, such as an activity note or a request from an agent. */
export function veil<T>(v: T): T {
  if (typeof v !== 'string' || !amountsHidden()) return v;
  return v.replace(IN_TEXT, (_m, before?: string, after?: string) =>
    before ? `${before}${MASK}` : `${MASK} ${after}`,
  ) as T;
}
