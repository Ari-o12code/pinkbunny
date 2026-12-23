import { units6ToString } from "@cashout/core/src/amount";
import { ROUTES, type Route } from "../routes";
import { accountError, defaultAmount, heldAmountError, heldPayout } from "../validate";
import type { LastSend } from "./lastSend";

/** The form for paying out waiting USDC: the last send's payout details and chain, and as much as one payout takes. */
export function heldForm(waiting: number, last: LastSend | undefined, current: Route) {
  const route = ROUTES.find((r) => r.id === last?.routeId) ?? current;
  const amount = units6ToString(heldPayout(waiting, route.currency));
  const account = last?.routeId === route.id ? last.account : "";
  const review =
    !route.p2p && !heldAmountError(amount, route.currency, waiting) && !accountError(route.currency, account);
  return { routeId: route.id, amount, account, bankCode: last?.bankCode, chainId: last?.chain, review };
}

/** The form "Send another" opens: a wallet send, with a fresh amount when the last run paid out waiting USDC. */
export function anotherSend(fromHeld: boolean, amount: string, currency: string) {
  return { fromHeld: false, amount: fromHeld ? defaultAmount(currency) : amount };
}
