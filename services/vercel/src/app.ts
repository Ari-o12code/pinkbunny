// One function serves the anchor under /anchor, the relayer under /relayer, and the anchor's stellar.toml.
import { Hono } from "hono";

interface Fetcher {
  fetch(req: Request): Response | Promise<Response>;
}

type Check = () => Promise<unknown>;
export interface Checks {
  db?: Check;
  accounts?: Check;
}

const probe = (check?: Check) =>
  check
    ? check().then(
        () => "ok",
        () => "unavailable",
      )
    : Promise.resolve("not configured");

export function combine(anchor: Hono, relayer: Hono, checks: Checks = {}): Fetcher {
  const app = new Hono();
  app.get("/health", async (c) => {
    c.header("Cache-Control", "no-store");
    const [db, accounts] = await Promise.all([probe(checks.db), probe(checks.accounts)]);
    const down = db === "unavailable" || accounts === "unavailable";
    return c.json({ db, accounts }, down ? 503 : 200);
  });
  // Funding runs inside a request so the platform does not freeze it halfway.
  const ready = async (_: unknown, next: () => Promise<void>) => {
    await checks.accounts?.().catch(() => undefined);
    await next();
  };
  app.use("/anchor/*", ready);
  app.use("/relayer/*", ready);
  app.get("/.well-known/stellar.toml", (c) => anchor.fetch(c.req.raw));
  app.route("/anchor", anchor);
  app.route("/relayer", relayer);
  app.notFound((c) => c.json({ error: "not found" }, 404));
  return app;
}

// Runs fn once and shares the result. A failure clears it so the next call tries again.
export function once(fn: Check): Check {
  let p: Promise<unknown> | undefined;
  return () =>
    (p ??= fn().catch((e: unknown) => {
      p = undefined;
      throw e;
    }));
}
