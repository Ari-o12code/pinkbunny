// Network wiring shared by the local and hosted relayer. Secrets come from the environment.
import { Account, Horizon, Keypair, NotFoundError, rpc } from "@stellar/stellar-sdk";
import { IRIS_SANDBOX, STELLAR, fetchBridgeFees, type IrisMessage } from "@cashout/core";
import { StaleSequenceError, type RelayerDeps } from "./app.js";

type Env = Record<string, string | undefined>;
const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export function networkDeps(env: Env, clientId: RelayerDeps["clientId"]): Omit<RelayerDeps, "meter" | "replay"> {
  const secret = env.RELAYER_SPONSOR_SECRET;
  if (!secret) throw new Error("missing RELAYER_SPONSOR_SECRET");
  const sponsor = Keypair.fromSecret(secret);
  const horizon = new Horizon.Server(STELLAR.horizon);
  const soroban = new rpc.Server(STELLAR.rpc);
  return {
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
    submitClassic: async (tx) => {
      try {
        return (await horizon.submitTransaction(tx)).hash;
      } catch (e) {
        const codes = (e as { response?: { data?: { extras?: { result_codes?: unknown } } } }).response?.data?.extras
          ?.result_codes;
        throw new Error(codes ? `horizon refused: ${JSON.stringify(codes)}` : String(e));
      }
    },
    prepare: (tx) => soroban.prepareTransaction(tx),
    // Waits for the ledger so callers never spend funds a pending invoke has not delivered yet.
    sendInvoke: async (tx) => {
      const r = await soroban.sendTransaction(tx);
      if (r.status === "TRY_AGAIN_LATER" || r.errorResult?.result.type === "txBadSeq")
        throw new StaleSequenceError("sponsor sequence taken");
      if (r.status === "ERROR") throw new Error(`invoke rejected: ${r.errorResult?.toXDR("base64") ?? "unknown"}`);
      for (let i = 0; i < 25; i++) {
        await new Promise((ok) => setTimeout(ok, 1_000));
        const got = await soroban.getTransaction(r.hash).catch(() => null);
        if (got?.status === rpc.Api.GetTransactionStatus.SUCCESS) return r.hash;
        if (got?.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`invoke failed on chain: ${r.hash}`);
      }
      throw new Error(`invoke not confirmed: ${r.hash}`);
    },
    getAttestation: async (domain, txHash) => {
      const r = await fetch(`${IRIS_SANDBOX}/v2/messages/${domain}?transactionHash=${encodeURIComponent(txHash)}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`iris ${r.status}`);
      const m = ((await r.json()) as { messages?: IrisMessage[] }).messages?.[0];
      return m?.status === "complete" && m.attestation && m.attestation !== "PENDING" ? m : null;
    },
    getBridgeFees: () => fetchBridgeFees(),
    loadAccount: async (id) => {
      try {
        const a = await horizon.loadAccount(id);
        return new Account(a.accountId(), a.sequenceNumber());
      } catch (e) {
        if (e instanceof NotFoundError) return null;
        throw e;
      }
    },
    escrow: env.ESCROW_CONTRACT ? { contract: env.ESCROW_CONTRACT, lps: list(env.ESCROW_LPS) } : undefined,
    clientId,
    payees: list(env.RELAYER_PAYEES),
    origins: list(env.RELAYER_ALLOWED_ORIGINS ?? "http://localhost:5173"),
  };
}
