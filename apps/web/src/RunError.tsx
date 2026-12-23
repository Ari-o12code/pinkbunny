import { TxLink } from "./TxLink";
import { TEST_USDC } from "./wallets/shortfall";

/** The line a stopped transfer shows. A USDC shortfall also offers test USDC. */
export function RunError({ error, faucet }: { error: string; faucet?: boolean }) {
  return (
    <>
      <p className="err">{error}</p>
      {faucet && (
        <p>
          <TxLink href={TEST_USDC}>Get test USDC</TxLink>
        </p>
      )}
    </>
  );
}
