import { describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { POOLER_OPTIONS, resettable } from "../src/db.js";

function fakeClient(name: string) {
  const end = vi.fn(async () => undefined);
  const query = (strings: TemplateStringsArray, ...values: unknown[]) =>
    `${name}:${strings.join("?")}:${values.length}`;
  return Object.assign(query, { end, json: (v: unknown) => ({ name, v }) }) as unknown as Sql & { end: typeof end };
}

describe("resettable db client", () => {
  it("passes queries and helpers through, and swaps the client on reset", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const made: ReturnType<typeof fakeClient>[] = [];
    const { sql, reset } = resettable(() => {
      const c = fakeClient(`c${made.length}`);
      made.push(c);
      return c;
    });
    expect(sql`select ${1}`).toBe("c0:select ?:1");
    expect(sql.json({ a: 1 } as never)).toEqual({ name: "c0", v: { a: 1 } });
    reset();
    expect(made[0].end).toHaveBeenCalledWith({ timeout: 0 });
    expect(sql`select 1`).toBe("c1:select 1:0");
    expect(made[1].end).not.toHaveBeenCalled();
  });
});

describe("pooler options", () => {
  it("never pipelines through the transaction pooler and limits each query", () => {
    expect(POOLER_OPTIONS).toMatchObject({ prepare: false, max: 1, max_pipeline: 1 });
    expect(POOLER_OPTIONS.query_timeout).toBeGreaterThan(0);
    expect(POOLER_OPTIONS.query_timeout * 1000).toBeLessThan(15_000);
  });
});
