import { useEffect, useRef, useState } from "react";
import type { BridgeFees } from "@cashout/core/src/bridgeFee";
import { CHAINS } from "./chains";
import { bridgeTime } from "./services/flow";
import { checkoutBurn, checkoutStages, runCheckout, type CheckoutStage } from "./services/checkout";
import { FeeInfo } from "./FeeInfo";
import { TxLink } from "./TxLink";
import { LowUsdcError } from "./userError";
import { RunError } from "./RunError";
import { UpdateBar } from "./UpdateBar";
import { useNewVersion } from "./newVersion";
import { beforeReload, fresh } from "./staleChunk";
import { pageDraft, saveDraft } from "./draft";
import { checkoutStep, steps } from "./stages";
import { userMessage } from "./errors";
import { reportError } from "./services/report";
import { WalletLine } from "./ConnectWallet";
import { chainFor, fits, onConnect, openPicker, setSource, useNeedsWallet, useWallet } from "./wallets/session";
import { ChainLogo } from "./ChainLogo";
import { SpeedResult } from "./SpeedBunny";
import { ranFast, transferTiming, type StageTimes } from "./services/timing";
import { formatFee, parseUsdc } from "./validate";

export interface Order {
  merchant: string;
  amount: string;
  reference: string;
  label: string;
  chainId?: string;
}
export type CheckoutEvent =
  { event: "stage"; stage: CheckoutStage } | { event: "paid"; tx: string } | { event: "error" };

interface Run {
  stages: CheckoutStage[];
  at: number;
  note: string;
  error: string;
  faucet?: boolean;
  hash: string;
  received: string;
  times: StageTimes;
  endAt?: number;
  fast: boolean;
}
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function Checkout({ order, onEvent }: { order: Order | null; onEvent?: (e: CheckoutEvent) => void }) {
  const [chainId, setChainId] = useState(() => {
    if (CHAINS.some((c) => c.id === order?.chainId)) return order!.chainId!;
    const d = pageDraft()?.chainId;
    return d && CHAINS.some((c) => c.id === d) ? d : CHAINS[0].id;
  });
  const [run, setRun] = useState<Run | null>(null);
  const newer = useNewVersion();
  const picked = useRef(chainId);
  useEffect(() => {
    picked.current = chainId;
  });
  useEffect(() => beforeReload(() => saveDraft({ chainId: picked.current })), []);
  const [fees, setFees] = useState<BridgeFees | null>();
  const chain = CHAINS.find((c) => c.id === chainId)!;
  const needsWallet = useNeedsWallet(chainId);
  const { connected } = useWallet();
  useEffect(() => void setSource(chainId), [chainId]);
  useEffect(
    () =>
      onConnect((c) => {
        if (!order?.chainId) setChainId((cur) => (fits(c, cur) ? cur : chainFor(c.kind)));
      }),
    [order?.chainId],
  );
  useEffect(() => {
    fresh(() => import("./services/relayer"))
      .then((r) => r.bridgeFees())
      .then(setFees, () => setFees(null));
  }, []);
  if (!order) return <p className="err">This checkout link is missing the merchant or the amount.</p>;
  const label = (id: Exclude<CheckoutStage, "bridge" | "connect">) =>
    ({
      send: `Send USDC from ${chain.label}`,
      pay: "Pay on Stellar",
    })[id];

  async function pay() {
    const stages = checkoutStages(chain.kind);
    setRun({ stages, at: 0, note: "", error: "", hash: "", received: "", times: {}, fast: false });
    const update = (u: Partial<Run>) => setRun((r) => (r ? { ...r, ...u } : r));
    let current: CheckoutStage | undefined;
    try {
      const { liveCheckoutDeps } = await fresh(() => import("./services/live"));
      const r = await runCheckout(
        { chain, merchant: order!.merchant, amount: order!.amount, reference: order!.reference },
        await liveCheckoutDeps(),
        {
          stage: (id) => {
            current = id;
            setRun((x) => (x ? { ...x, times: { [id]: Date.now(), ...x.times } } : x));
            update({ at: stages.indexOf(id), note: "" });
            onEvent?.({ event: "stage", stage: id });
          },
          note: (note) => update({ note }),
          bridged: (fast) => update({ fast }),
        },
      );
      update({ at: stages.length, hash: r.hash, received: r.received, note: "", endAt: Date.now() });
      onEvent?.({ event: "paid", tx: r.hash });
    } catch (e) {
      reportError(e, current, chain.wallet);
      update({ error: userMessage(e, current, "Payment"), faucet: e instanceof LowUsdcError });
      onEvent?.({ event: "error" });
    }
  }

  const price = parseUsdc(order.amount) ?? 0n;
  const loading = chain.kind === "bridge" && fees === undefined;
  const burn = chain.kind === "bridge" && price > 0n && !loading ? checkoutBurn(fees ?? null, chain.id, price) : null;
  const transferFee = burn ? burn.gross - price : 0n;

  if (!run)
    return (
      <div>
        {newer && <UpdateBar />}
        <h2>Pay {order.label || "this merchant"}</h2>
        <p className="amount">{order.amount} USDC</p>
        <fieldset>
          <legend>Send from</legend>
          <div className="chips">
            {CHAINS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`chip ${c.id === chainId ? "on" : ""}`}
                aria-pressed={c.id === chainId}
                onClick={() => setChainId(c.id)}
              >
                <ChainLogo id={c.id} />
                {c.label}
              </button>
            ))}
          </div>
          <WalletLine chainId={chainId} />
        </fieldset>
        <dl>
          {transferFee > 0n && (
            <>
              <dt>Transfer fee</dt>
              <dd>
                <FeeInfo
                  amount={formatFee(transferFee)}
                  detail="Circle's fee for a fast transfer. We cover the Stellar fee."
                />
              </dd>
            </>
          )}
          {burn && (
            <>
              <dt>Arrives</dt>
              <dd>
                {burn.plan.fast
                  ? `In ${bridgeTime(burn.plan, chain.id)}`
                  : `In ${bridgeTime(burn.plan, chain.id)}, by standard transfer while fast transfer is unavailable`}
              </dd>
            </>
          )}
          <dt>Paid to</dt>
          <dd>{short(order.merchant)} on Stellar testnet</dd>
          {order.reference && (
            <>
              <dt>Reference</dt>
              <dd>{order.reference}</dd>
            </>
          )}
        </dl>
        {chain.kind === "native" && <small>Holding XLM? It's swapped to USDC in the same transaction.</small>}
        {needsWallet ? (
          <button onClick={() => openPicker()}>Connect wallet</button>
        ) : (
          <button onClick={pay} disabled={loading}>
            Pay with {connected?.name ?? chain.wallet}
          </button>
        )}
      </div>
    );

  const done = !!run.hash;
  const timing = run.endAt ? transferTiming(run.times, run.endAt) : null;
  return (
    <div>
      {newer && (done || !!run.error) && <UpdateBar />}
      <h2>{done ? "Paid" : run.error ? "Stopped" : "Paying"}</h2>
      <ol className="stages">
        {steps(
          run.stages,
          run.at,
          (id) => checkoutStep(id, run.stages[1]) as Exclude<CheckoutStage, "bridge" | "connect">,
        ).map(({ key, state }) => (
          <li key={key} className={state === "now" && run.error ? "" : state}>
            {label(key)}
          </li>
        ))}
      </ol>
      {run.note && !run.error && <p>{run.note}</p>}
      {done && timing && <SpeedResult timing={timing} fast={ranFast(run.fast, chain.kind)} arrived="Paid" />}
      {done && (
        <p>
          {short(order.merchant)} received {run.received} USDC.{" "}
          <TxLink href={`https://stellar.expert/explorer/testnet/tx/${run.hash}`}>See the transaction</TxLink>
        </p>
      )}
      {run.error && (
        <>
          <RunError error={run.error} faucet={run.faucet} />
          <button onClick={() => setRun(null)}>Try again</button>
        </>
      )}
    </div>
  );
}
