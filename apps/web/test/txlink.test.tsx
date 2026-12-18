import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TxLink } from "../src/TxLink";

describe("transaction link", () => {
  it("renders as a pill that opens the explorer in a new tab", () => {
    const html = renderToStaticMarkup(
      <TxLink href="https://stellar.expert/explorer/testnet/tx/abc">Paid on Stellar</TxLink>,
    );
    expect(html).toContain('class="txlink"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Paid on Stellar");
    expect(html).toContain("(opens in a new tab)");
  });
});
