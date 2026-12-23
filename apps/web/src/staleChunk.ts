const KEY = "pinkbunny:chunk-reload";
const WINDOW_MS = 60_000;

export const shouldReload = (last: string | null, now: number) => !last || now - Number(last) > WINDOW_MS;

const savers = new Set<() => void>();

/** Registers what to keep before the page reloads for a new version. Returns the undo. */
export function beforeReload(save: () => void) {
  savers.add(save);
  return () => void savers.delete(save);
}

/** Saves the form, then loads the newest build. */
export function reloadKeepingForm(win: Window = window) {
  for (const save of savers) save();
  win.location.reload();
}

// After a deploy, an open tab can still ask for a chunk that no longer exists. Last resort: keep the form and reload once.
// Preventing the event makes the import resolve to undefined, which fresh() turns into a wait for the reload.
export const reloadOnStaleChunk = (win: Window = window) =>
  win.addEventListener("vite:preloadError", (e) => {
    const now = Date.now();
    if (!shouldReload(win.sessionStorage.getItem(KEY), now)) return;
    e.preventDefault();
    win.sessionStorage.setItem(KEY, String(now));
    reloadKeepingForm(win);
  });

/** A dynamic import that waits for the reload, instead of failing, when its chunk went missing in a deploy. */
export async function fresh<T>(load: () => Promise<T>): Promise<T> {
  const m = await load();
  return m === undefined ? new Promise<T>(() => undefined) : m;
}
