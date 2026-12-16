import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Hosts the app may call; nothing else loads or connects.
const CONNECT = [
  "https://horizon-testnet.stellar.org",
  "https://soroban-testnet.stellar.org",
  "https://friendbot.stellar.org",
  "https://api.devnet.solana.com",
  "https://iris-api-sandbox.circle.com",
  "https://testanchor.stellar.org",
];

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  `connect-src 'self' ${CONNECT.join(" ")}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

// Build only: the dev server injects inline scripts for hot reload.
const csp = (): Plugin => ({
  name: "csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
    ),
});

export default defineConfig({
  plugins: [react(), csp()],
});
