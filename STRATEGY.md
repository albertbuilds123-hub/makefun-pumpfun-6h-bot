# STRATEGY.md — Surge Rider

## The game

10 SOL of paper money, one 6-hour window of pump.fun bonding-curve events (TradeEvent,
CreateEvent, CompleteEvent), ranked by net PnL in lamports. Fees are 95 bps protocol +
30 bps creator on every trade plus 105,000 lamports per transaction, so a round trip
costs about 2.5% of the stake in curve fees plus two tx fees. Guardrails: a round trip
of at least 0.01 SOL on each of at least 20 coins, max drawdown 50%. The entry is
executed twice and the two action logs must match byte for byte, so the bot must be
fully deterministic.

## What the data says

On the kit's frozen dev window (1,222 universe coins over 24h, ~27 launches/hour):

- Most curves die fast: 59% see their creator sell, only 2.9% ever complete.
- But runners exist: 22% of coins reach 2× their create price within 600 slots, 5.5%
  reach 5×, 3.2% reach 10×. With ≥3 trades and ≥3 distinct buyers in the first 40
  slots, 38% reach 2×.
- The kit's own pilots all lose on this window: momentum −9.39 SOL (95% drawdown),
  reversion −4.02 SOL, sniper −0.49 SOL. Momentum loses by pyramiding 2 SOL stakes
  into losers; the sniper loses by buying nearly every launch at age ≤3 slots with
  symmetric 15% take-profit / 12% stop exits.

## The strategy

**Enter only a verified burst, while the curve is young.** A curve becomes a buy at
age 5–40 slots when, over the last 12 slots, net SOL inflow is ≥0.3, there are ≥3
buys from ≥6 distinct non-creator wallets, the price is up 15–80% from its create
price, and it sits within 10% of its window high. Skipped when the creator has sold,
the creator's own create-slot buys exceed 2.5 SOL, any single sell took ≥50% of the
real SOL reserve, or real SOL is outside 0.3–40. One buy per coin, 0.05 SOL, capped
at 1% of real reserves. No adds, no pyramiding.

**Asymmetric exits.** The fee drag means symmetric exits need a win rate no
young-curve filter delivers, so losers are cut near −10% of cost (curve fees and tx
fees included in the basis) while winners are allowed to ride: 75% sold at +60%, the
rest trailed 25% from its peak once up 15%. Hard time limit of 150 slots, immediate
exit on a creator sell, on a large single sell, or after 600 slots with no trade.

**Guardrail pacing.** The run must end with round trips on ≥20 coins. When filled
coins lag 30 coins scaled by elapsed block time over 6h, the bot opens 0.01 SOL probe
round trips on liquid curves and sells them as soon as the buy lands.

**Determinism.** No clock, no randomness, no I/O. State is per-coin tapes in
insertion-ordered maps fed by the batch stream; the exit loop runs before entries
each batch; at most 16 orders per batch.

## How the parameters were chosen

Sweeps on the dev window with the kit's local sim port (each cell scored as the mean
over two failed-transaction draws), preferring flat regions over single best cells:

| change (all else held fixed) | effect on dev net PnL |
|---|---|
| minBuyers 3 → 5 | −0.49 → −0.27 SOL |
| minBuyers 5 → 6 (final exits) | +0.07 → +0.15 SOL |
| minBuyers 6 → 8 | +0.15 → +0.01 SOL (too selective) |
| maxHold 900 → 150 slots (stake 0.05) | −0.13 → −0.04 SOL |
| trail 0.15 → 0.25 (tp1Gain 0.5) | −0.01 → +0.07 SOL |
| tp1Part 0.5 → 0.75 | +0.15 → +0.16 SOL |
| stake 0.15 → 0.05 SOL (maxHold 150) | −0.13 → −0.04 SOL |

Final parameters are the flat region around minBuyers 6, minFlowSol 0.3, minRunup
0.15, stopLoss 0.10, tp1Gain 0.6, tp1Part 0.75, trail 0.25, maxHold 150, stakeSol
0.05 — not the single best cell of any one sweep.

## Verification (dev window)

- `grade-local --driver process` (the kit's own grader path, two executions):
  **+0.168 SOL**, 246 fills, 117 coins, 117 round trips, 29% win rate, max drawdown
  1.67%, 0 rejected, action logs byte-for-byte identical. Guardrails met.
- Local sim port, four failed-tx draws: +0.159…+0.166 SOL; without failed txs
  +0.160 SOL; at 2× fees +0.009 SOL on grade-local (≈breakeven).
- Regime split: first half −0.084 SOL, second half +0.245 SOL; first 6h −0.043 SOL,
  last 6h +0.133 SOL (31–33 coins each, above the 20-coin guardrail). The edge
  depends on the window containing runners, and the top 3 coins make 29% of the
  gains — the final 6h window is a fresh draw, so the dev score is evidence, not a
  promise.
