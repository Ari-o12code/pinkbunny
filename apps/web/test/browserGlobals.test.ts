// Browsers have no Node globals, so the send paths must not rely on them.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { buildEvmBurn } from "@cashout/core/src/evmBurn";
import { escrowOp } from "@cashout/core/src/escrow";
import { encodeForwarderHookData } from "@cashout/core/src/hookData";
import { STELLAR } from "@cashout/core/src/constants";

const NODE_GLOBALS = /(?<![\w.])(Buffer|process|global|__dirname|require)\s*[.(]/;

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

describe("browser bundle", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses no Node global without importing it", () => {
    const roots = [join(__dirname, "../src"), join(__dirname, "../../../packages/core/src")];
    const bare = roots.flatMap(files).filter((f) => {
      const src = readFileSync(f, "utf8");
      const m = src.match(NODE_GLOBALS);
      return m && !new RegExp(`import \\{[^}]*\\b${m[1]}\\b[^}]*\\} from "`).test(src);
    });
    expect(bare).toEqual([]);
  });

  it("builds every burn and escrow call with no Buffer global", () => {
    vi.stubGlobal("Buffer", undefined);
    const recipient = Keypair.random().publicKey();
    expect(buildEvmBurn({ chain: "baseSepolia", amount: 100_000n, recipient })).toHaveLength(2);
    expect(encodeForwarderHookData(recipient).length).toBeGreaterThan(0);
    const op = escrowOp(STELLAR.cctpForwarder, "open", {
      user: recipient,
      lp: recipient,
      amount: 1_000_000n,
      payoutRef: new Uint8Array(32),
    });
    expect(op).toBeTruthy();
  });
});
