import { Horizon } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";

/** Horizon with a request timeout, so a stalled call fails well inside the function's time limit. */
export function horizonServer(url: string = STELLAR.horizon, timeoutMs = 20_000) {
  const server = new Horizon.Server(url, { allowHttp: url.startsWith("http://") });
  server.httpClient.defaults.timeout = timeoutMs;
  return server;
}
