// One function serves the anchor under /anchor, the relayer under /relayer, and the anchor's stellar.toml.
import { Hono } from "hono";

interface Fetcher {
  fetch(req: Request): Response | Promise<Response>;
}

export function combine(anchor: Hono, relayer: Hono, dbReady?: () => Promise<unknown>): Fetcher {
  const app = new Hono();
  app.get("/health", async (c) => {
    c.header("Cache-Control", "no-store");
    const db = dbReady
      ? await dbReady().then(
          () => "ok",
          () => "unavailable",
        )
      : "not configured";
    return c.json({ db }, db === "unavailable" ? 503 : 200);
  });
  app.get("/.well-known/stellar.toml", (c) => anchor.fetch(c.req.raw));
  app.route("/anchor", anchor);
  app.route("/relayer", relayer);
  app.notFound((c) => c.json({ error: "not found" }, 404));
  return app;
}
