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

  it("shows no step numbers", () => {
    expect(html).not.toContain("step-num");
  });

  it("colours the section headings and the account field heading dark pink", async () => {
    expect(html.match(/class="head"/g)).toHaveLength(4);
    expect(html).toContain('<span class="head">Account number</span>');
    expect(html).toContain('<legend class="head">Send from</legend>');
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.head \{\s*color: var\(--pink-600\);/);
  });

  it("labels step 2 Amount and step 3 Select bank or payout method, shown as one card that opens the list", () => {
    expect(html).toMatch(/<label><span class="head">Amount<\/span><div class="field">/);
    expect(html).toMatch(/<legend class="head">Select bank or payout method<\/legend>/);
    expect(html).toMatch(/<button type="button" class="route on picker" aria-expanded="false"/);
    expect(html).toContain('class="chevron"');
    expect(html.match(/class="route /g)).toHaveLength(1);
    expect(html).toContain(ROUTES[0].label);
    expect(html).not.toContain(ROUTES[1].label);
    expect(html).not.toContain("<select");
    expect(html).not.toContain("Other payout methods");
  });

  it("keeps a locked widget to its one route, with nothing to open", () => {
    const locked = renderToStaticMarkup(<CashOut preset={{ routeId: ROUTES[1].id, amount: "0.1", lock: true }} />);
    expect(locked.match(/class="route /g)).toHaveLength(1);
    expect(locked).not.toContain("picker");
  });
});

describe("amount area", () => {
  it("keeps the payout figure in proportion and puts each note under the amount on its own line", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const size = Number(css.match(/\.headline > strong \{[^}]*font-size: (\d+)px/)?.[1]);
    expect(size).toBeLessThanOrEqual(24);
    const weight = Number(css.match(/\.headline > strong \{[^}]*font-weight: (\d+)/)?.[1]);
    expect(weight).toBeLessThan(700);
    expect(css).toMatch(/label > small \+ small \{[^}]*display: block/);
  });
});

describe("connected wallet line", () => {
  it("is small, secondary text", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const size = Number(css.match(/\.wallet-note \{[^}]*font-size: (\d+)px/)?.[1]);
    expect(size).toBeLessThanOrEqual(12);
  });
});

describe("section spacing", () => {
  it("leaves more room between the form's sections, with no lines or boxes added", async () => {
    const html = renderToStaticMarkup(<CashOut />);
    expect(html).toContain('<form class="cashout-form"');
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const gap = Number(css.match(/\.cashout-form > \.headline \{[^}]*margin-bottom: (\d+)px/)?.[1]);
    expect(gap).toBeGreaterThanOrEqual(24);
    expect(css).not.toMatch(/\.cashout-form[^{]*\{[^}]*border/);
  });
});

describe("trader payout bank heading", () => {
  it("is dark pink like the other headings", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/CashOut.tsx", import.meta.url), "utf8");
    expect(src).toContain('<span className="head">Bank</span>');
  });
});
