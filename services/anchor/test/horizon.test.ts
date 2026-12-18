import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { horizonServer } from "../src/horizon";

describe("horizonServer", () => {
  const silent = createServer(() => undefined).listen(0);
  afterAll(() => void silent.close());

  it("gives up on a Horizon that never answers", async () => {
    const { port } = silent.address() as AddressInfo;
    const started = Date.now();
    await expect(horizonServer(`http://127.0.0.1:${port}`, 200).loadAccount("GA")).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
