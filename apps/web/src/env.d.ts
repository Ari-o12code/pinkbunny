interface ImportMetaEnv {
  readonly VITE_ANCHOR_DOMAIN?: string;
  readonly VITE_RELAYER_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
