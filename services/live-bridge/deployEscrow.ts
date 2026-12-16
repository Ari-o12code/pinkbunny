// Deploys the P2P escrow to testnet with a throwaway deployer. The constructor fixes admin, token, treasury and fee.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  StrKey,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { ESCROW_FEE_BPS, ESCROW_TIMEOUT_SECS, STELLAR } from "@cashout/core";

const SITE = process.env.SITE?.trim() || "pinkbunny-psi.vercel.app";
const WASM = process.env.WASM ?? "../../contracts/escrow/target/wasm32v1-none/release/cashout_escrow.wasm";
const server = new rpc.Server(STELLAR.rpc);
const log = (s: string) => console.log(`[deploy] ${s}`);
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function submit(signer: Keypair, op: xdr.Operation) {
  const source = await server.getAccount(signer.publicKey());
  const tx = await server.prepareTransaction(
    new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
      .addOperation(op)
      .setTimeout(120)
      .build(),
  );
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("transaction refused");
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const r = await server.getTransaction(sent.hash);
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return r;
    if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`transaction failed ${sent.hash}`);
  }
  throw new Error("transaction not confirmed");
}

async function main() {
  const info = (await (await fetch(`https://${SITE}/anchor/p2p/info`)).json()) as { admin?: string; treasury?: string };
  const { admin, treasury } = info;
  if (!admin || !treasury || !StrKey.isValidEd25519PublicKey(admin) || !StrKey.isValidEd25519PublicKey(treasury))
    throw new Error("site did not publish an escrow admin and treasury");
  log(`admin ${admin.slice(0, 6)}, treasury ${treasury.slice(0, 6)}`);

  const deployer = Keypair.random();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${deployer.publicKey()}`);
  if (!fb.ok) throw new Error(`friendbot ${fb.status}`);

  const wasm = readFileSync(WASM);
  await submit(deployer, Operation.uploadContractWasm({ wasm }));
  const wasmHash = createHash("sha256").update(wasm).digest();
  log(`wasm uploaded, sha256 ${wasmHash.toString("hex").slice(0, 16)}`);

  const created = await submit(
    deployer,
    Operation.createCustomContract({
      address: new Address(deployer.publicKey()),
      wasmHash,
      salt: randomBytes(32),
      constructorArgs: [
        new Address(admin).toScVal(),
        new Address(STELLAR.usdcContract).toScVal(),
        new Address(treasury).toScVal(),
        nativeToScVal(ESCROW_FEE_BPS, { type: "u32" }),
        nativeToScVal(ESCROW_TIMEOUT_SECS, { type: "u64" }),
      ],
    }),
  );
  const contract = String(scValToNative(created.returnValue!));

  const sim = await server.simulateTransaction(
    new TransactionBuilder(new Account(deployer.publicKey(), "0"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR.passphrase,
    })
      .addOperation(Operation.invokeContractFunction({ contract, function: "config", args: [] }))
      .setTimeout(60)
      .build(),
  );
  if (rpc.Api.isSimulationError(sim) || !sim.result) throw new Error("config read failed");
  const c = scValToNative(sim.result.retval) as Record<string, unknown>;
  if (
    c.admin !== admin ||
    c.treasury !== treasury ||
    c.token !== STELLAR.usdcContract ||
    Number(c.fee_bps) !== ESCROW_FEE_BPS
  )
    throw new Error("deployed config does not match");
  log(`escrow ${contract}`);
}

main().catch((e) => {
  console.error(`[deploy] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
