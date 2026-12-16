import { afterAll, beforeAll, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { Keypair } from "@stellar/stellar-sdk";
import { readAnchorToml, sep10Token, sep24Withdraw, transferInfo } from "@cashout/core";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/store.js";

// Our own anchor client against the anchor over real HTTP.
let server: ServerType;
let app: ReturnType<typeof createApp>;
let domain = "";

beforeAll(async () => {
  await new Promise<void>((done) => {
    server = serve({ fetch: (r) => app.fetch(r), port: 0, hostname: "127.0.0.1" }, () => done());
  });
  domain = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  app = createApp(
    {
      homeDomain: domain,
      baseUrl: `http://${domain}`,
      signingKey: Keypair.random(),
      jwtSecret: "k".repeat(40),
      distributionAccount: Keypair.random().publicKey(),
    },
    { store: new MemoryStore(), loadAccount: async () => null },
  );
});
afterAll(() => new Promise<void>((done) => server.close(() => done())));

it("signs in and starts a withdrawal with the core client", async () => {
  const toml = await readAnchorToml(domain, { allowHttp: true });
  expect(toml.sep24).toBe(`http://${domain}/sep24`);
  const info = await transferInfo(toml.sep24);
  expect(info?.withdraw).toHaveProperty("USDC");

  const user = Keypair.random();
  const token = await sep10Token(domain, toml, user);
  await expect(sep10Token(domain, toml, Keypair.random(), user.publicKey())).rejects.toThrow(/token 4\d\d/);

  const res = await sep24Withdraw(toml, token, { asset: "USDC", account: user.publicKey(), amount: "10" });
  expect(res.status).toBe(200);
  expect(res.body.type).toBe("interactive_customer_info_needed");
  expect(String(res.body.url)).toContain(`http://${domain}/sep24/webapp/`);
});
