// Checks a local PinkBunny started with "pnpm demo": site up, SEP-10 sign-in on the anchor, relayer builds an account.
import { Keypair } from "@stellar/stellar-sdk";
import { readAnchorToml, sep10Token } from "@cashout/core";

const site = "http://localhost:5173";
const anchor = "localhost:8787";
const relayer = "http://localhost:8788";

// Waits until the address answers. With anyStatus, any HTTP answer counts, so a 404 shows the server is up.
async function waitFor(url: string, anyStatus = false, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok || anyStatus) return r;
    } catch {}
    await new Promise((f) => setTimeout(f, 2000));
  }
  throw new Error(`${url} did not answer`);
}

const page = await (await waitFor(site)).text();
if (!page.includes("PinkBunny")) throw new Error("site did not serve the PinkBunny page");
console.log("site: serves the PinkBunny page");

await waitFor(`http://${anchor}/.well-known/stellar.toml`);
const user = Keypair.random();
const token = await sep10Token(anchor, await readAnchorToml(anchor, { allowHttp: true }), user);
if (!token) throw new Error("anchor gave no SEP-10 token");
console.log("anchor: SEP-10 sign-in works");

await waitFor(`${relayer}/`, true);
const r = await fetch(`${relayer}/v1/accounts`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: site },
  body: JSON.stringify({ account: Keypair.random().publicKey() }),
});
const body = (await r.json()) as { transaction?: string };
if (!r.ok || !body.transaction) throw new Error(`relayer could not build a sponsored account (${r.status})`);
console.log("relayer: builds a sponsored account from the funded fee sponsor");
console.log("Local demo works.");
