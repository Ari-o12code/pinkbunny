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

  it("labels step 2 Amount and step 3 Select bank, with every payout in one dropdown", () => {
    expect(html).toMatch(/class="step-num"[^>]*>2<\/span>Amount/);
    expect(html).toMatch(/class="step-num"[^>]*>3<\/span>Select bank\/payout method/);
    expect(html).toContain('aria-label="Select bank/payout method"');
    expect(html.match(/<option /g)).toHaveLength(ROUTES.length);
    for (const r of ROUTES) expect(html).toContain(`${r.label} (${r.currency})`);
    expect(html).not.toContain("Other payout methods");
  });

  it("keeps a locked widget to its one route, with no dropdown", () => {
    const locked = renderToStaticMarkup(<CashOut preset={{ routeId: ROUTES[1].id, amount: "0.1", lock: true }} />);
    expect(locked.match(/class="route /g)).toHaveLength(1);
    expect(locked).not.toContain('aria-label="Select bank/payout method"');
  });
});

describe("step numbers", () => {
  it("sit in dark filled circles", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const rule = css.match(/\.step-num \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("background: var(--ink)");
    expect(rule).toContain("border-radius: 50%");
  });
});

describe("amount area", () => {
  it("keeps the payout figure in proportion and puts each note under the amount on its own line", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const size = Number(css.match(/\.headline > strong \{[^}]*font-size: (\d+)px/)?.[1]);
    expect(size).toBeLessThanOrEqual(24);
    expect(css).toMatch(/label > small \+ small \{[^}]*display: block/);
  });
});
