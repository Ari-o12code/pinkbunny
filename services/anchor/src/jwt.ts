// Minimal HS256 JWT for SEP-10 sessions.
import { createHmac, timingSafeEqual } from "node:crypto";

export interface Claims {
  iss: string;
  sub: string;
  iat: number;
  exp: number;
  jti: string;
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const HEADER = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
const mac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest();

export function signJwt(claims: Claims, secret: string): string {
  const body = `${HEADER}.${b64(JSON.stringify(claims))}`;
  return `${body}.${b64(mac(secret, body))}`;
}

/** Claims if the signature, header, issuer and expiry all check out, else null. */
export function verifyJwt(token: string, secret: string, iss: string, now = Date.now() / 1000): Claims | null {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s || h !== HEADER) return null;
  const want = mac(secret, `${h}.${p}`);
  const got = Buffer.from(s, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(p, "base64url").toString()) as Claims;
    if (c.iss !== iss || typeof c.sub !== "string" || !(c.exp > now)) return null;
    return c;
  } catch {
    return null;
  }
}
