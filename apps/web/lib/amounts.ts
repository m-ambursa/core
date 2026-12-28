'use client';
import { useSyncExternalStore } from 'react';

/**
 * Hide money figures on this device, for example when someone can see the screen. It only changes what is shown:
 * nothing sent to the server changes. It works inside the signed-in app only, never on the client payment pages.
 */
// Where the choice is saved.
const KEY = 'nc.amounts.hidden';
// Shown in place of figures.
export const MASK = '••••';
// True only inside the signed-in app.
let inApp = false;
// The current choice.
let hidden = false;
// Screens waiting to redraw.
const subs = new Set<() => void>();
// tell: redraw them.
const tell = () => subs.forEach((f) => f());
// read: the saved choice.
const read = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return hidden;
  }
};

/** Called by the app layout: reads the saved choice and follows changes made in other tabs. */
export function startAmounts() {
  // A change in another tab.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) {
      hidden = read();
      tell();
    }
  };
  // Switch hiding on.
  inApp = true;
  hidden = read();
  tell();
  // Listen for changes.
  window.addEventListener('storage', onStorage);
  // Undo when leaving the app.
  return () => {
    inApp = false;
    tell();
    window.removeEventListener('storage', onStorage);
  };
}

// amountsHidden: whether to mask now.
export const amountsHidden = () => inApp && hidden;

// setAmountsHidden: save the choice.
export function setAmountsHidden(v: boolean) {
  hidden = v;
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* private mode: lasts until the page closes */
  }
  // Redraw.
  tell();
}

/** Also makes the calling component draw again when the choice changes. */
export function useAmountsHidden() {
  return useSyncExternalStore(
    (f) => {
      // Subscribe this screen.
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    amountsHidden,
    () => false,
  );
}

// Currency signs and codes.
const CODE = '₦|\\$|£|€|\\b(?:NGN|USD|GBP|EUR|N(?=\\d))';
// Finds money written in text.
const IN_TEXT = new RegExp(
  `(${CODE})\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:k|m|bn?|thousand|million|billion)\\b)?|\\b\\d[\\d,]*(?:\\.\\d+)?\\s?(?:(?:k|m|thousand|million|billion)\\s)?(naira|dollars|pounds|euros|NGN|USD|GBP|EUR)\\b`,
  'gi',
);
/** Hides amounts written inside a sentence, such as an activity note or a request from an agent. */
export function veil<T>(v: T): T {
  // Nothing to hide.
  if (typeof v !== 'string' || !amountsHidden()) return v;
  // Swap each amount for dots.
  return v.replace(IN_TEXT, (_m, before?: string, after?: string) =>
    before ? `${before}${MASK}` : `${MASK} ${after}`,
  ) as T;
}
