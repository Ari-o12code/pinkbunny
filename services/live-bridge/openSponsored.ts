import { TransactionBuilder, type Keypair } from "@stellar/stellar-sdk";
import { STELLAR, checkSponsoredAccountTx } from "@cashout/core";

type Post = (path: string, body: unknown) => Promise<Record<string, string>>;
const status = (e: unknown) => Number(/ (\d{3}):/.exec(String(e))?.[1] ?? 0);

/** Opens a sponsored account, building again when a parallel opening took the sponsor's sequence number. */
export async function openSponsored(post: Post, user: Keypair, tries = 3) {
  for (let i = 1; ; i++) {
    const built = await post("/v1/accounts", { account: user.publicKey() }).catch((e: unknown) => {
      if (i > 1 && status(e) === 409) return null;
      throw e;
    });
    if (!built) return;
    const opener = TransactionBuilder.fromXDR(built.transaction, STELLAR.passphrase);
    if ("innerTransaction" in opener) throw new Error("unexpected fee bump");
    if (checkSponsoredAccountTx(opener, opener.source) !== user.publicKey())
      throw new Error("account tx for someone else");
    opener.sign(user);
    try {
      await post("/v1/accounts/submit", { transaction: opener.toXDR() });
      return;
    } catch (e) {
      if (status(e) < 500 || i >= tries) throw e;
      console.log(`[open] retrying after ${status(e)}`);
    }
  }
}
