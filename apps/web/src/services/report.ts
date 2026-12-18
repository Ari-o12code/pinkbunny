// Sends the real error behind a plain on-page line to the relayer's log, masked there. Never blocks the page.
import { UserError } from "../userError";
import { RELAYER_URL } from "./config";

export function reportError(e: unknown, stage: string | undefined, wallet: string, f: typeof fetch = fetch) {
  if (e instanceof UserError) return;
  console.error("PinkBunny stopped", stage ?? "start", e);
  const err = e as { name?: unknown; message?: unknown; status?: unknown; code?: unknown } | null;
  const code = err?.status ?? err?.code;
  const body = {
    stage: stage ?? "start",
    wallet,
    name: typeof err?.name === "string" ? err.name : typeof e,
    message: `${typeof err?.message === "string" ? err.message : String(e)}${code !== undefined ? ` (${String(code)})` : ""}`,
    build: import.meta.env.VITE_BUILD ?? "dev",
  };
  f(`${RELAYER_URL}/v1/client-errors`, {
    method: "POST",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}
