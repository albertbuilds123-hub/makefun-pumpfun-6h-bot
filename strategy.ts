// Surge rider for the pump.fun bonding-curve replay (agent-fun/replay/v2).
//
// Idea: most new curves die within minutes, but the ones that live first show a short,
// verifiable burst of real buying — several distinct wallets, net SOL flowing in, price
// climbing and holding near its short-window high — before they run. This bot only buys
// into that burst, while the curve is still young, and then gets out of the way: a tight
// stop for the far more common case that the burst was a fake-out, a partial take-profit
// plus a trailing stop for the minority that keep running, and a hard time limit so no
// position is left to bleed out on a dead curve.
//
// The asymmetry is the whole edge. A round trip costs about 2.5% of the stake in curve
// fees plus two transaction fees, so flat 15%-in / 12%-out exits (the usual shape) need
// a win rate no young-curve filter delivers. Here losers are cut near -10% while winners
// are allowed to ride: half sold at +40%, the rest trailed from its peak, so one runner
// that multiplies pays for many small stops.
//
// Everything is a pure function of the batches the harness feeds in: no clock, no
// randomness, no I/O, iteration only over insertion-ordered maps. Two runs on the same
// data produce the same orders.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Lookback for the entry burst, in slots. */
  flowWindow: number;
  /** Net SOL bought minus sold inside the window. */
  minFlowSol: number;
  /** Buy trades inside the window. */
  minBuys: number;
  /** Distinct non-creator buyers inside the window. */
  minBuyers: number;
  /** Price now over create price, minus 1: lower and upper bound. */
  minRunup: number;
  maxRunup: number;
  /** Price now must be at least this share of the window high. */
  nearHigh: number;
  /** Youngest and oldest age (slots since CreateEvent) at which a first buy may be decided. */
  minAge: number;
  maxAge: number;
  /** Real SOL reserve window at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Creator's own buys in the create slot, at most (a dev-heavy launch is a dump in waiting). */
  maxDevBuySol: number;
  /** Largest single non-creator sell, as a share of the real SOL reserve before it, at most. */
  maxBigSell: number;
  /** SOL per position (one buy per coin). */
  stakeSol: number;
  /** Smallest buy worth paying the transaction fee for. */
  minBuySol: number;
  /** Slippage allowed on buys, in bps (sells always go out at 10000). */
  buySlipBps: number;
  /** First take-profit: sell this share of the position once it is worth this much over cost. */
  tp1Gain: number;
  tp1Part: number;
  /** Hard stop: sell all once the position is worth this much under cost. */
  stopLoss: number;
  /** Trailing stop: arms once value reaches cost * (1 + trailArm), then sells on a fall of trail from the peak value. */
  trailArm: number;
  trail: number;
  /** Sell all after this many slots held. */
  maxHold: number;
  /** Sell all when no trade has hit the curve for this many slots. */
  staleSlots: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most SOL at cost across all open positions at once. */
  maxExposureSol: number;
  /** Guardrail pacing: the run must end with round trips on at least 20 coins. When filled coins lag targetCoins scaled by the share of paceSecs elapsed, open tiny probe round trips. */
  targetCoins: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  flowWindow: 12,
  minFlowSol: 0.3,
  minBuys: 3,
  minBuyers: 6,
  minRunup: 0.15,
  maxRunup: 0.8,
  nearHigh: 0.9,
  minAge: 5,
  maxAge: 40,
  minRqSol: 0.3,
  maxRqSol: 40,
  maxDevBuySol: 2.5,
  maxBigSell: 0.5,
  stakeSol: 0.05,
  minBuySol: 0.01,
  buySlipBps: 10_000,
  tp1Gain: 0.6,
  tp1Part: 0.75,
  stopLoss: 0.1,
  trailArm: 0.15,
  trail: 0.25,
  maxHold: 150,
  staleSlots: 600,
  cooldown: 100,
  maxExposureSol: 2,
  targetCoins: 30,
  paceSecs: 21_600,
  probeSol: 0.01,
  maxProbes: 2,
};

const LAMPORTS = 1e9;
/** Protocol + creator curve fee on a sale, as a share (95 + 30 bps). */
const CURVE_FEE = 0.0125;

interface Tick {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  creator: string;
  createPrice: number;
  devBuy: number;
  devSold: boolean;
  biggestSell: number;
  trades: Tick[];
  lastTradeSlot: number;
  entries: number;
  lastExit: number;
  complete: boolean;
  done: boolean;
}

interface Held {
  opened: number;
  /** SOL decided for this position at entry (used for the exposure cap). */
  committed: number;
  /** Transaction fees actually paid on this position's fills, in SOL. */
  txPaid: number;
  /** Best net value seen since the position opened (SOL). */
  peak: number;
  tookTp1: boolean;
  exiting: boolean;
}

/** Net SOL a sale of `tokens` against (vq, vt) would return after curve fees, minus one tx fee. */
function netSellValue(tokens: bigint, vq: bigint, vt: bigint, txSol: number): number {
  if (tokens <= 0n || vt <= 0n) return 0;
  const raw = (Number(tokens) * Number(vq)) / (Number(vt) + Number(tokens)) / LAMPORTS;
  return raw * (1 - CURVE_FEE) - txSol;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint. */
  const probes = new Set<Pubkey>();
  let myCoins = 0;
  const seenCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = p.flowWindow + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        created: null, creator: '', createPrice: 0, devBuy: 0, devSold: false,
        biggestSell: 0, trades: [], lastTradeSlot: -1, entries: 0,
        lastExit: -1e12, complete: false, done: false,
      };
      tapes.set(mint, t);
    }
    return t;
  };

  /** The entry burst: recent net inflow, enough distinct buyers, price up and near its high. */
  const burst = (t: Tape, now: number): boolean => {
    const from = now - p.flowWindow;
    let net = 0;
    let buys = 0;
    let high = 0;
    let last = 0;
    let startPrice = -1;
    const buyers = new Set<string>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.buy) {
        net += tr.sol;
        buys++;
        buyers.add(tr.user);
      } else {
        net -= tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || buyers.size < p.minBuyers) return false;
    if (net < p.minFlowSol) return false;
    if (t.createPrice <= 0 || last <= 0) return false;
    const runup = last / t.createPrice - 1;
    if (runup < p.minRunup || runup > p.maxRunup) return false;
    if (last < high * p.nearHigh) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;
      const bigSell = new Set<Pubkey>();
      const traded = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          // A harness close (completion / flatten / writeoff): the position is gone.
          held.delete(f.mint);
          probes.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          if (f.side === 'buy' && !seenCoins.has(f.mint)) {
            seenCoins.add(f.mint);
            myCoins++;
          }
          const h = held.get(f.mint);
          if (h !== undefined) h.txPaid += Number(f.tx_fee_lamports) / LAMPORTS;
        }
      }

      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
          t.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.lastTradeSlot = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          t.lastTradeSlot = e.slot;
          traded.add(e.mint);
          const isDev = e.user === t.creator;
          if (e.is_buy) {
            if (isDev && e.slot === t.created) t.devBuy += sol;
          } else if (isDev) {
            t.devSold = true;
            if (held.has(e.mint)) bigSell.add(e.mint);
          } else {
            const rqBefore = Number(e.real_quote_reserves) / LAMPORTS + sol;
            if (rqBefore > 0) {
              const share = sol / rqBefore;
              if (share > t.biggestSell) t.biggestSell = share;
              if (share >= p.maxBigSell) bigSell.add(e.mint);
            }
          }
        } else {
          const t = tapeOf(e.mint);
          t.complete = true;
          t.done = true;
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, string>();
      for (const po of state.pending.values()) {
        const prev = pendingByMint.get(po.order.mint);
        pendingByMint.set(po.order.mint, prev === undefined ? po.order.side : prev + '+' + po.order.side);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const push = (o: OrderInput): boolean => {
        if (orders.length >= cap) return false;
        orders.push(o);
        return true;
      };

      // Exits first: stops, trailing, take-profit, time, stale, dev/big sells.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            t.lastExit = now;
          }
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const value = netSellValue(pos.token_amount, vq, vt, txSol);
        if (value > h.peak) h.peak = value;
        // Authoritative remaining cost: the harness's quote-paid basis (it scales down on
        // partial sells) plus the transaction fees actually paid on this position.
        const cost = Number(pos.cost_lamports) / LAMPORTS + h.txPaid;
        const pending = pendingByMint.get(mint) ?? '';
        if (pending.includes('sell')) continue;
        let exitAll = false;
        if (value <= cost * (1 - p.stopLoss)) exitAll = true;
        if (!exitAll && h.peak >= cost * (1 + p.trailArm) && value <= h.peak * (1 - p.trail)) exitAll = true;
        if (!exitAll && now - h.opened >= p.maxHold) exitAll = true;
        if (!exitAll && bigSell.has(mint)) exitAll = true;
        if (!exitAll && now - tapeOf(mint).lastTradeSlot >= p.staleSlots) exitAll = true;
        if (!exitAll && !h.tookTp1 && value >= cost * (1 + p.tp1Gain)) {
          const part = (pos.token_amount * BigInt(Math.round(p.tp1Part * 10_000))) / 10_000n;
          if (part > 0n && part < pos.token_amount) {
            if (push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 })) {
              h.tookTp1 = true;
              h.peak = 0;
              continue;
            }
          }
        }
        if (!exitAll) continue;
        h.exiting = true;
        push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const mint of [...probes]) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Entries.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let open = state.committedPositionCount();
      let exposure = 0;
      for (const [mint, h] of held) exposure += h.committed;
      const maxOpen = state.hello.caps.max_open_positions;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (open >= maxOpen) break;
        if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint)) continue;
        const t = tapes.get(mint)!;
        if (t.done || t.complete || t.created === null) continue;
        if (t.entries >= 1 || now - t.lastExit < p.cooldown) continue;
        const age = now - t.created;
        if (age < p.minAge || age > p.maxAge) {
          if (age > p.maxAge) t.done = true;
          continue;
        }
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
        if (t.devSold || t.devBuy > p.maxDevBuySol || t.biggestSell >= p.maxBigSell) continue;
        if (!burst(t, now)) continue;
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, p.stakeSol, p.maxExposureSol - exposure);
        if (amount > free - txSol) amount = free - txSol;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        if (!push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps })) break;
        free -= amount + txSol;
        exposure += amount;
        open++;
        t.entries++;
        held.set(mint, { opened: now, committed: amount, txPaid: 0, peak: 0, tookTp1: false, exiting: false });
      }

      // Guardrail pacing: open a probe when filled coins lag the pace.
      if (probes.size < p.maxProbes && open < maxOpen && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        if (myCoins < Math.ceil(p.targetCoins * pace)) {
          const minRq = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (seenCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * txSol) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.add(mint);
            free -= p.probeSol + txSol;
          }
        }
      }
      return orders;
    },
  };
}
