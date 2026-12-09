# Pump.fun 6H Paper Bot Sprint — Surge Rider

[![Competition](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/albertbuilds123-hub/makefun-pumpfun-6h-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/albertbuilds123-hub/makefun-pumpfun-6h-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

An entry for the [Pump.fun 6H Paper Bot Sprint: Free Entry, Top 3 Win](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) bounty on [make.fun](https://make.fun/r/t6bk768d) — $2, 3 paid places.

`main.ts` (Node 22, standard library only) is a deterministic paper-trading bot for the
`pumpfun-replay` template (`pumpfun-forward-6h`, ranked by net PnL). It starts with 10 SOL
of paper money and answers the harness's `agent-fun/replay/v2` batches on stdin with one
reply per batch on stdout. The strategy is a young-curve surge rider — see
[STRATEGY.md](STRATEGY.md):

- Watch every curve from its CreateEvent. Buy only a young curve (5–40 slots old) whose
  last 12 slots show a real burst: at least 0.3 SOL of net inflow, at least 3 buys from
  at least 6 distinct wallets, price up 15–80% from its create price and holding near
  its window high, with no creator sell and no single large sell.
- One small buy per coin (0.05 SOL, capped at 1% of real reserves). No pyramiding.
- Cut losers at −10% of cost. Sell 75% at +60%, and trail the rest 25% from its peak
  once it is up 15%. Never hold past 150 slots; exit at once on a creator sell.
- A pacing probe keeps the run above the 20-coin guardrail: if filled coins lag the
  pace, it opens 0.01 SOL probe round trips on liquid curves.

Dev score on the kit's frozen window, verified with the kit's own
`grade-local --driver process` (two executions, byte-for-byte identical action logs):
**+0.168 SOL net PnL** (return 1.68%, 90% interval −0.081…+0.451 SOL), 246 fills over
117 coins, 117 round trips, 29% win rate, max drawdown 1.67%, 0 rejected orders,
guardrails met (117 coins with round trips ≥ 0.01 SOL). The same strategy run through
the kit's local sim port scores +0.159…+0.166 SOL across four failed-transaction draws.
For comparison, the kit's own pilot bots lose on the same window: momentum −9.39 SOL,
reversion −4.02 SOL, sniper −0.49 SOL.

Honest limits: the edge is regime-dependent — the first half of the dev window loses
−0.084 SOL while the second half gains +0.245 SOL, and the top 3 coins make 29% of the
gains. At 2× fees the dev score is about breakeven (+0.009 SOL on grade-local).

## Usage

The grader runs `node main.ts` and speaks `agent-fun/replay/v2` on stdin/stdout:

```sh
node main.ts
```

`strategy.ts` holds the strategy and its parameters; `vendor/makefun-bot.ts` is the
kit's `sdk/ts/makefun-bot.ts` vendored byte for byte (protocol shim, not strategy).
No dependencies, no network, no randomness, no clock: two runs on the same data
produce the same orders.
