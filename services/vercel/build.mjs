// Writes .vercel/output (Build Output API v3): the built site as static files and one Node function.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const out = join(root, ".vercel", "output");
const site = join(root, "apps", "web", "dist");
const func = join(out, "functions", "api.func");

if (!existsSync(join(site, "index.html"))) throw new Error("build apps/web first");
rmSync(out, { recursive: true, force: true });
mkdirSync(func, { recursive: true });
cpSync(site, join(out, "static"), { recursive: true });

await build({
  entryPoints: [join(here, "src", "api.ts")],
  outfile: join(func, "index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  minify: true,
  legalComments: "none",
  // Some dependencies still call require; give the ESM bundle one.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

writeFileSync(
  join(func, ".vc-config.json"),
  JSON.stringify({
    runtime: "nodejs24.x",
    handler: "index.mjs",
    launcherType: "Nodejs",
    maxDuration: 30,
    regions: ["lhr1"],
  }),
);
writeFileSync(join(func, "package.json"), JSON.stringify({ type: "module" }));

const security = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=63072000",
};
const noFraming = { "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'" };
writeFileSync(
  join(out, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "/(.*)", headers: security, continue: true },
        // Only the widget and checkout may be framed. API routes set their own headers.
        {
          src: "^/(?!(?:widget|checkout)\\.html$|anchor(?:/|$)|relayer(?:/|$)|health$|\\.well-known/).*",
          headers: noFraming,
          continue: true,
        },
        { src: "^/\\.well-known/stellar\\.toml$", dest: "/api" },
        { src: "^/(anchor|relayer)(/.*)?$", dest: "/api" },
        { src: "^/health$", dest: "/api" },
        { handle: "filesystem" },
        { src: "/(.*)", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);
console.log("wrote .vercel/output");
