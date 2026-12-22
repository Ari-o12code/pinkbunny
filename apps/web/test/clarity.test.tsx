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
  it("shows what you get at the top of the fee box, in proportion, and nowhere under the amount", async () => {
    const html = renderToStaticMarkup(<CashOut />);
    expect(html).not.toContain("headline");
    expect(html).not.toContain("You get about");
    const box = html.slice(html.indexOf('<div class="quote">'));
    expect(box.indexOf("<span>You get</span>")).toBeGreaterThan(-1);
    expect(box.indexOf("<span>You get</span>")).toBeLessThan(box.indexOf("<span>Fee</span>"));
    expect(box).toMatch(/<strong class="get">[^<]+<\/strong>/);
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const size = Number(css.match(/\.quote \.get \{[^}]*font-size: (\d+)px/)?.[1]);
    expect(size).toBeGreaterThanOrEqual(18);
    expect(size).toBeLessThanOrEqual(24);
    const weight = Number(css.match(/\.quote \.get \{[^}]*font-weight: (\d+)/)?.[1]);
    expect(weight).toBeLessThan(700);
    expect(css).toMatch(/label > small \+ small \{[^}]*display: block/);
  });
});

describe("section headings", () => {
  it("are a little larger and bolder than the 14px labels, still dark pink", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const rule = css.match(/\.head \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("var(--pink-600)");
    const size = Number(rule.match(/font-size: (\d+)px/)?.[1]);
    expect(size).toBeGreaterThan(14);
    expect(size).toBeLessThanOrEqual(16);
    expect(Number(rule.match(/font-weight: (\d+)/)?.[1])).toBe(700);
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
    const gap = Number(css.match(/\.cashout-form > label \{[^}]*margin-bottom: (\d+)px/)?.[1]);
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

describe("desktop layout", () => {
  it("stretches the form card to the hero's height and keeps the fee box and button at the bottom", async () => {
    const html = renderToStaticMarkup(<CashOut />);
    expect(html).toContain('<form class="cashout-form"');
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    const desk = css.slice(css.indexOf("@media (min-width: 821px)"));
    expect(desk).toMatch(/\.grid > \.card:has\(> \.cashout-form\) \{[^}]*align-self: stretch/);
    expect(desk).toMatch(/\.card > \.cashout-form \{[^}]*flex: 1/);
    expect(desk).toMatch(/\.cashout-form > \.quote \{[^}]*margin-top: auto/);
    expect(css).toMatch(/\.hero \{[^}]*align-self: stretch/);
  });
});

describe("fee wording", () => {
  it("claims only the Stellar fees we pay, never all network fees", async () => {
    const { readFileSync } = await import("node:fs");
    const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8").replace(/\s+/g, " ");
    const files = ["CashOut.tsx", "Checkout.tsx", "CheckoutPage.tsx"].map(src);
    for (const f of files) expect(f).not.toMatch(/We cover network fees|Network fees are covered/);
    expect(files[0]).toContain("We cover Stellar fees on sends from Solana, Base and Ethereum.");
    expect(files[1]).toContain("Circle's fee for a fast transfer. We cover the Stellar fee.");
    expect(files[2]).toContain("We cover Stellar fees on payments from Solana, Base and Ethereum.");
    const app = src("App.tsx");
    expect(app).toContain("We cover the Stellar fees when you send from another chain.");
    expect(app).not.toContain("We cover the fees on Stellar.");
  });
});

describe("fee box labels", () => {
  it("keep You get and Fee on one line when the fee note opens", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.quote > span:nth-child\(odd\) \{[^}]*white-space: nowrap/);
    const html = renderToStaticMarkup(<CashOut />);
    const box = html.slice(html.indexOf('<div class="quote">'));
    expect(box).toMatch(/^<div class="quote"><span>You get<\/span><strong[^>]*>[^<]*<\/strong><span>Fee<\/span>/);
  });
});
