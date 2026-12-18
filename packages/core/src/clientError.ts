// A browser error report, cut down to what helps trace a failure. Keys, hashes, numbers and emails are masked.
const FIELDS = ["stage", "wallet", "name", "message", "build"] as const;
const MASKS: [RegExp, string][] = [
  [/\S+@\S+/g, "<email>"],
  [/\b[GCMS][A-Z2-7]{55}\b/g, "<stellar>"],
  [/0x[0-9a-fA-F]{8,}/g, "<hex>"],
  [/[A-Za-z0-9+/=_-]{32,}/g, "<blob>"],
  [/\d{6,}/g, "<num>"],
];

export function clientReport(body: Record<string, unknown>): string {
  return FIELDS.map((k) => {
    let v = typeof body[k] === "string" ? (body[k] as string) : "";
    v = v.replace(/[^\x20-\x7e]/g, " ").slice(0, k === "message" ? 300 : 40);
    for (const [re, to] of MASKS) v = v.replace(re, to);
    return `${k}=${JSON.stringify(v)}`;
  }).join(" ");
}
