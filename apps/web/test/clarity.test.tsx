import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CashOut } from "../src/CashOut";
import { ChainLogo } from "../src/ChainLogo";
import { CHAINS } from "../src/chains";
import { ROUTES } from "../src/routes";

describe("form clarity", () => {
  const html = renderToStaticMarkup(<CashOut />);

  it("shows a logo on every Send from chain", () => {
    for (const c of CHAINS) expect(renderToStaticMarkup(<ChainLogo id={c.id} />), c.id).toContain("chain-logo");
    expect(html.match(/class="chain-logo"/g)).toHaveLength(CHAINS.length);
  });

  it("numbers the three form sections in order", () => {
    const nums = [...html.matchAll(/class="step-num"[^>]*>(\d)</g)].map((m) => m[1]);
    expect(nums).toEqual(["1", "2", "3"]);
  });

  it("shows only the chosen payout option with an Other options button", () => {
    expect(html.match(/class="route /g)).toHaveLength(1);
    expect(html).toContain(ROUTES[0].label);
    expect(html).not.toContain(ROUTES[1].label);
    expect(html).toContain(">Other options</button>");
  });

  it("keeps a locked widget to its one route with no Other options button", () => {
    const locked = renderToStaticMarkup(<CashOut preset={{ routeId: ROUTES[1].id, amount: "0.1", lock: true }} />);
    expect(locked.match(/class="route /g)).toHaveLength(1);
    expect(locked).not.toContain(">Other options</button>");
  });
});
