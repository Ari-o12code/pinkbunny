import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

// Hosts the app may call; nothing else loads or connects.
const BASE_CONNECT = [
  "https://horizon-testnet.stellar.org",
  "https://soroban-testnet.stellar.org",
  "https://friendbot.stellar.org",
  "https://api.devnet.solana.com",
  "https://iris-api-sandbox.circle.com",
  "https://testanchor.stellar.org",
];

// Our anchor and relayer come from the build environment.
export function connectHosts(env: Record<string, string | undefined>) {
  const anchor = env.VITE_ANCHOR_DOMAIN ?? "localhost:8787";
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(anchor);
  const relayer = new URL(env.VITE_RELAYER_URL ?? "http://localhost:8788").origin;
  return [...BASE_CONNECT, `${local ? "http" : "https"}://${anchor}`, relayer];
}

export const cspFor = (connect: string[]) =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    `connect-src 'self' ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");

// Build only: the dev server injects inline scripts for hot reload.
const csp = (policy: string): Plugin => ({
  name: "csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
    ),
});

// On Vercel the anchor and relayer share the site's public domain.
const host = process.env.PINKBUNNY_DOMAIN || (process.env.VERCEL ? "www.pinkbunny.app" : undefined);
if (host) {
  process.env.VITE_ANCHOR_DOMAIN ??= host;
  process.env.VITE_RELAYER_URL ??= `https://${host}/relayer`;
}

process.env.VITE_BUILD ??= (process.env.VERCEL_GIT_COMMIT_SHA ?? "dev").slice(0, 7);

/** Writes the commit the site was built from, so checks can wait for a release to go live. */
const version = (): Plugin => ({
  name: "version",
  generateBundle() {
    const sha = process.env.VERCEL_GIT_COMMIT_SHA ?? "dev";
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ sha }) });
  },
});

export default defineConfig(({ mode }) => ({
  plugins: [react(), version(), csp(cspFor(connectHosts(loadEnv(mode, process.cwd(), "VITE_"))))],
  build: { rolldownOptions: { input: { main: "index.html", widget: "widget.html", checkout: "checkout.html" } } },
}));
