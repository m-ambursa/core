/** When the session ends while someone is working, the open page asks them to sign in again in a popup, then the request carries on. */
// Asks the person to sign in again.
type Ask = () => Promise<void>;
// The popup, if a page offers one.
let ask: Ask | null = null;
// The popup now open.
let pending: Promise<void> | null = null;
// Last sign-in time.
let signedInAt = 0;

// onSessionEnd: a page registers its popup.
export function onSessionEnd(handler: Ask) {
  ask = handler;
  return () => {
    if (ask === handler) ask = null;
  };
}

/** Requests that fail together share one popup; one that was sent before the last sign-in just goes again. Null when no page can show it (then the caller goes to /login). */
export function signInAgain(sentAt: number): Promise<void> | null {
  // Already signed in since: just retry.
  if (sentAt < signedInAt) return Promise.resolve();
  // A popup is already open.
  if (pending) return pending;
  // No popup available.
  if (!ask) return null;
  // Open it.
  pending = ask()
    .then(() => {
      // Note the sign-in.
      signedInAt = Date.now();
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
