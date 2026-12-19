import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SaveAccount } from "../src/CashOut";

describe("save account button", () => {
  it("is a real button until saved, then shows a saved mark", () => {
    const off = renderToStaticMarkup(<SaveAccount saved={false} onSave={() => undefined} />);
    expect(off).toContain('class="save"');
    expect(off).toContain("Save this account for next time");
    expect(off).not.toContain("disabled");
    const on = renderToStaticMarkup(<SaveAccount saved onSave={() => undefined} />);
    expect(on).toContain("Saved");
    expect(on).toContain('aria-pressed="true"');
    expect(on).toContain("disabled");
  });
});
