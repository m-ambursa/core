/** When the session ends while someone is working, the open page asks them to sign in again in a popup, then the request carries on. */
type Ask = () => Promise<void>;
let ask: Ask | null = null;
let pending: Promise<void> | null = null;
let signedInAt = 0;

export function onSessionEnd(handler: Ask) {
  ask = handler;
  return () => {
    if (ask === handler) ask = null;
  };
}

/** Requests that fail together share one popup; one that was sent before the last sign-in just goes again. Null when no page can show it (then the caller goes to /login). */
export function signInAgain(sentAt: number): Promise<void> | null {
  if (sentAt < signedInAt) return Promise.resolve();
  if (pending) return pending;
  if (!ask) return null;
  pending = ask()
    .then(() => {
      signedInAt = Date.now();
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
