# Pump.fun 6H Paper Bot Sprint

[![Competition](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/albertbuilds123-hub/makefun-pumpfun-6h-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/albertbuilds123-hub/makefun-pumpfun-6h-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

An entry for the [Pump.fun 6H Paper Bot Sprint](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) bounty on [make.fun](https://make.fun/r/t6bk768d) — $2, 3 paid places. Paper money only; no real funds traded.

`main.ts` (Node 22, standard library only) is the entrypoint of a deterministic surge-rider bot for the pump.fun bonding-curve replay. It wires the strategy in `strategy.ts` to the replay protocol in `vendor/makefun-bot.ts`, which speaks `agent-fun/replay/v2` on stdin/stdout.

The strategy only buys into a short, verifiable burst of real buying — several distinct wallets, net SOL flowing in, price climbing and holding near its short-window high — while the curve is still young. Losers are cut near -10% with a tight stop; winners ride with half sold at +40% and the rest trailed from the peak; a hard time limit keeps no position bleeding on a dead curve. A pacing guardrail opens tiny probe round trips when filled coins lag the target, so the run never stalls for want of flow. Everything is a pure function of the batches the harness feeds in: no clock, no randomness, no I/O, so the same replay always yields the same orders.

## Files

- `main.ts` — entrypoint: runs the strategy through the replay protocol.
- `strategy.ts` — the surge-rider strategy and its parameters.
- `STRATEGY.md` — the strategy write-up: idea, edge, and guardrails.
- `vendor/makefun-bot.ts` — the vendored replay protocol (state, orders, runner).

## Usage

```sh
node cli/makefun.mjs grade-local --kit . --bot <your repository> --driver process
```
