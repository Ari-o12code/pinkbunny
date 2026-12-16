// Local entry. The sponsor secret comes from the environment, never from the repo.
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Account, Horizon, Keypair, NotFoundError, rpc } from "@stellar/stellar-sdk";
import { IRIS_SANDBOX, STELLAR, type IrisMessage } from "@cashout/core";
import { createApp } from "./app.js";

const need = (k: string) => process.env[k] ?? (console.error(`missing ${k}`), process.exit(1));
const sponsor = Keypair.fromSecret(need("RELAYER_SPONSOR_SECRET"));
const horizon = new Horizon.Server(STELLAR.horizon);
const soroban = new rpc.Server(STELLAR.rpc);
const port = Number(process.env.PORT ?? 8788);

const app = createApp({
  sponsor,
  loadSponsor: async () => {
    const a = await horizon.loadAccount(sponsor.publicKey());
    return new Account(a.accountId(), a.sequenceNumber());
  },
  accountExists: async (id) => {
    try {
      await horizon.loadAccount(id);
      return true;
    } catch (e) {
      if (e instanceof NotFoundError) return false;
      throw e;
    }
  },
  submitClassic: async (tx) => (await horizon.submitTransaction(tx)).hash,
  prepare: (tx) => soroban.prepareTransaction(tx),
  sendInvoke: async (tx) => {
    const r = await soroban.sendTransaction(tx);
    if (r.status === "ERROR") throw new Error("send failed");
    return r.hash;
  },
  getAttestation: async (domain, txHash) => {
    const r = await fetch(`${IRIS_SANDBOX}/v2/messages/${domain}?transactionHash=${encodeURIComponent(txHash)}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`iris ${r.status}`);
    const m = ((await r.json()) as { messages?: IrisMessage[] }).messages?.[0];
    return m?.status === "complete" && m.attestation && m.attestation !== "PENDING" ? m : null;
  },
  clientId: (c) => getConnInfo(c).remote.address ?? "unknown",
  payees: (process.env.RELAYER_PAYEES ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean),
  origins: (process.env.RELAYER_ALLOWED_ORIGINS ?? "http://localhost:5173").split(",").map((o) => o.trim()),
});

serve({ fetch: app.fetch, port }, () => console.log(`relayer on :${port}`));
