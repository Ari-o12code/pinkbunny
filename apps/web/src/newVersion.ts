import { useEffect, useState } from "react";

const EVERY_MS = 5 * 60_000;
const FOCUS_GAP_MS = 30_000;

/** True when the server runs a different build than this tab. */
export async function newerBuild(running: string, f: typeof fetch = fetch): Promise<boolean> {
  if (!running || running === "dev") return false;
  const r = await f("/version.json", { cache: "no-store" });
  if (!r.ok) return false;
  const { sha } = (await r.json()) as { sha?: unknown };
  return typeof sha === "string" && /^[0-9a-f]{7,40}$/.test(sha) && !sha.startsWith(running);
}

/** Checks for a new build every few minutes and when the tab comes back into view. */
export function useNewVersion(running = import.meta.env.VITE_BUILD ?? "dev") {
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    if (running === "dev") return;
    let last = 0;
    let stopped = false;
    const check = () => {
      if (stopped || Date.now() - last < FOCUS_GAP_MS) return;
      last = Date.now();
      newerBuild(running).then(
        (n) => n && !stopped && setNewer(true),
        () => undefined,
      );
    };
    const onShow = () => document.visibilityState === "visible" && check();
    const timer = setInterval(check, EVERY_MS);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [running]);
  return newer;
}
