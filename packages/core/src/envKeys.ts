// Reads Stellar keys from the environment with a plain message when one is missing or wrong.
import { StrKey } from "@stellar/stellar-sdk";

export class EnvKeyError extends Error {}

type Env = Record<string, string | undefined>;

const fix = (file: string) => `Run "pnpm demo" to make test keys, or fill in ${file}.`;

export function secretKey(env: Env, name: string, file: string): string {
  const v = env[name]?.trim();
  if (!v) throw new EnvKeyError(`${name} is not set. ${fix(file)}`);
  if (!StrKey.isValidEd25519SecretSeed(v)) throw new EnvKeyError(`${name} is not a Stellar secret key. ${fix(file)}`);
  return v;
}

export function publicKey(env: Env, name: string, file: string): string {
  const v = env[name]?.trim();
  if (!v) throw new EnvKeyError(`${name} is not set. ${fix(file)}`);
  if (!StrKey.isValidEd25519PublicKey(v)) throw new EnvKeyError(`${name} is not a Stellar account. ${fix(file)}`);
  return v;
}

export function publicKeys(env: Env, name: string, file: string): string[] {
  const list = (env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!list.length) throw new EnvKeyError(`${name} is not set. ${fix(file)}`);
  for (const v of list)
    if (!StrKey.isValidEd25519PublicKey(v))
      throw new EnvKeyError(`${name} has an entry that is not a Stellar account. ${fix(file)}`);
  return list;
}

export function text(env: Env, name: string, file: string): string {
  const v = env[name]?.trim();
  if (!v) throw new EnvKeyError(`${name} is not set. ${fix(file)}`);
  return v;
}
