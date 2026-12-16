import { Horizon, NotFoundError } from "@stellar/stellar-sdk";
import type { AnchorDeps } from "./app.js";

/** Signers and threshold from Horizon. Only a missing account falls back to its own key. */
export const horizonAccounts =
  (horizon: Horizon.Server): AnchorDeps["loadAccount"] =>
  async (id) => {
    try {
      const a = await horizon.loadAccount(id);
      return {
        signers: a.signers.map((s) => ({ key: s.key, weight: s.weight })),
        medThreshold: a.thresholds.med_threshold,
      };
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  };
