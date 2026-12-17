// Fills the hosted settings from one master secret and the project's production domain.
// Explicit variables still win, so any key can be set on its own.
import { hkdfSync } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";

type Env = Record<string, string | undefined>;

// The site's public domain on Vercel. PINKBUNNY_DOMAIN overrides it.
export const SITE_DOMAIN = "www.pinkbunny.app";
// The escrow deployed on testnet for the hosted keys. ESCROW_CONTRACT overrides it.
export const HOSTED_ESCROW = "CACLYLLXOKZFXQ7SYU6NXJVM7UPLLEKFRD4RMH5UWWKA6KPXWODLTUD4";
// The account testanchor.stellar.org lists in its stellar.toml, where US dollar withdrawals are paid.
export const TEST_ANCHOR_ACCOUNT = "GCSGSR6KQQ5BP2FXVPWRL6SWPUSFWLVONLIBJZUKTVQB5FYJFVL6XOXE";

const derive = (master: string, label: string) => Buffer.from(hkdfSync("sha256", master, "pinkbunny", label, 32));

export function hostedEnv(env: Env): Env {
  const out: Env = { ...env };
  const set = (k: string, v: () => string | undefined) => {
    if (!out[k]) out[k] = v();
  };
  const master = env.PINKBUNNY_SECRET;
  if (master) {
    if (master.length < 32) throw new Error("PINKBUNNY_SECRET must be at least 32 characters");
    const key = (label: string) => Keypair.fromRawEd25519Seed(derive(master, label)).secret();
    set("ANCHOR_SIGNING_SECRET", () => key("anchor-signing"));
    set("ANCHOR_DISTRIBUTION_SECRET", () => key("anchor-distribution"));
    set("RELAYER_SPONSOR_SECRET", () => key("relayer-sponsor"));
    set("ESCROW_ADMIN", () => Keypair.fromRawEd25519Seed(derive(master, "escrow-admin")).publicKey());
    set("ANCHOR_JWT_SECRET", () => derive(master, "anchor-jwt").toString("base64url"));
  }
  const dist = out.ANCHOR_DISTRIBUTION_SECRET;
  set("ANCHOR_DISTRIBUTION_ACCOUNT", () => (dist ? Keypair.fromSecret(dist).publicKey() : undefined));
  set("RELAYER_PAYEES", () => [out.ANCHOR_DISTRIBUTION_ACCOUNT, TEST_ANCHOR_ACCOUNT].filter(Boolean).join(","));
  set("ESCROW_LPS", () => out.ANCHOR_DISTRIBUTION_ACCOUNT);
  if (master) set("ESCROW_CONTRACT", () => HOSTED_ESCROW);
  const host = env.PINKBUNNY_DOMAIN || (env.VERCEL ? SITE_DOMAIN : undefined);
  if (host) {
    set("ANCHOR_HOME_DOMAIN", () => host);
    set("ANCHOR_BASE_URL", () => `https://${host}/anchor`);
    set("RELAYER_ALLOWED_ORIGINS", () => `https://${host}`);
  }
  return out;
}
