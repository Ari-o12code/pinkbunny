const KEY = "pinkbunny:chunk-reload";
const WINDOW_MS = 60_000;

export const shouldReload = (last: string | null, now: number) => !last || now - Number(last) > WINDOW_MS;

// After a deploy, an open tab asks for chunks that no longer exist. Reload once to pick up the new build.
export const reloadOnStaleChunk = (win: Window = window) =>
  win.addEventListener("vite:preloadError", (e) => {
    const now = Date.now();
    if (!shouldReload(win.sessionStorage.getItem(KEY), now)) return;
    e.preventDefault();
    win.sessionStorage.setItem(KEY, String(now));
    win.location.reload();
  });
