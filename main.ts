// Pump.fun 6H paper bot: a surge rider for the pump.fun bonding-curve replay.
// The strategy lives in strategy.ts as pure functions over the batches the
// harness feeds in; this file only wires it to the replay protocol in
// vendor/makefun-bot.ts, which speaks agent-fun/replay/v2 on stdin/stdout.
import { createStrategy } from "./strategy.ts";
import { runBot } from "./vendor/makefun-bot.ts";

// Deterministic by construction: the strategy is pure functions of the
// batches, so the same replay always yields the same orders.
const result = await runBot(createStrategy());
console.error(`replay finished: ${result.batches} batches answered`);
