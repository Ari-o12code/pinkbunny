// Fails the build when a browser chunk calls a Node global that browsers don't have.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "../dist");
const NODE_CALL = /(?<![\w$.])(Buffer|global|require)\s*\.\w+\(/g;
const POLYFILL = "Attempt to allocate Buffer larger";

const found = readdirSync(dir, { recursive: true })
  .filter((f) => f.endsWith(".js"))
  .flatMap((f) => {
    const src = readFileSync(join(dir, f), "utf8");
    if (src.includes(POLYFILL)) return [];
    return [...src.matchAll(NODE_CALL)].map((m) => `${f}: ${m[0]}`);
  });

if (found.length) {
  console.error(`Node globals in the browser bundle:\n${found.join("\n")}`);
  process.exit(1);
}
console.log("No Node globals in the browser bundle.");
