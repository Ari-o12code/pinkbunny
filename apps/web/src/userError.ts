/** An error whose message is written for people and is safe to show as is. */
export class UserError extends Error {}

/** The wallet holds too little USDC for the amount chosen. The page offers test USDC. */
export class LowUsdcError extends UserError {}
