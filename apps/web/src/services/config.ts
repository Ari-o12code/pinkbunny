// Service endpoints, set at build time. The defaults are for local development.
export const ANCHOR_DOMAIN: string = import.meta.env.VITE_ANCHOR_DOMAIN ?? "localhost:8787";
export const RELAYER_URL: string = import.meta.env.VITE_RELAYER_URL ?? "http://localhost:8788";

export const isLocal = (host: string) => /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host);
