// BTC Ledger entry: a conservative trend-gated bot for ETH, SOL and RAY quoted in BTC.
//
// It starts from 1 BTC of paper money and answers one decision per candle line. The score rewards
// final BTC times one minus the worst drawdown, so this bot trades rarely and small: it holds at
// most one position, bought with the minimum 20% of total holdings, only after a confirmed
// 8-hour uptrend, and it leaves on a 2% stop or a 4% trailing stop. At most two signal entries
// are taken in the whole window. If no trade has filled by step 240, it makes one minimum-size
// round trip so the entry clears the one-filled-trade bar with the least possible exposure.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per stdin line, one JSON decision per
// stdout line, nothing else on either stream. Prices are pBTC integer strings; every comparison
// below is exact BigInt arithmetic, with no float, clock or randomness, so two runs on the same
// candles answer byte for byte the same. Lines are split on "\n" alone; a line that cannot be
// read is answered with a hold so the bot stays in lockstep.
//
// Position tracking follows the fill rule: an order decided on an asset's line fills at the open
// of that asset's next candle, the next step's (t + 15 minutes). When the asset's next line
// closes later than that, the order was rejected and nothing changed. A buy of 20% while flat is
// always affordable (the BTC balance is the whole of holdings), and a sell of 100% always closes
// the position, so no balance simulation is needed.

const STEP_MS = 15 * 60_000;
const BUY_PCT = 20;
const SELL_PCT = 100;
const WINDOW = 32; // 32 steps of 15 minutes: the 8-hour trend window
const MAX_ENTRIES = 2;
const COOLDOWN_STEPS = 32;
const LAST_ENTRY_STEP = 200;
const FORCE_STEP = 240;
const HOLD = { action: 'hold' } as const;

interface Position {
  asset: string;
  entry: bigint;
  peak: bigint;
  forced: boolean;
}

interface Pending {
  side: 'buy' | 'sell';
  asset: string;
  t: number;
  forced: boolean;
}

const closes = new Map<string, bigint[]>();
const stepOf = new Map<number, number>();
let position: Position | null = null;
let pending: Pending | null = null;
let signalEntries = 0;
let traded = false;
let lastExitStep = -1_000_000;

/** Every line of stdin, split on "\n" alone and decoded as UTF-8; a last line with no newline is yielded too. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/** The step index of a close time: steps are numbered in the order their times are first seen. */
function stepIndex(t: number): number {
  let k = stepOf.get(t);
  if (k === undefined) {
    k = stepOf.size;
    stepOf.set(t, k);
  }
  return k;
}

/**
 * The decision for one candle line. Entry needs the close above its 32-step average and a gain
 * of at least 0.5% over those 32 steps (close * 1000 >= close32ago * 1005). Exit is a close at
 * or under 98% of the fill open, or at or under 96% of the highest close since entry. A forced
 * position is sold on the first line after its fill.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) || typeof open !== 'string' || typeof close !== 'string' || !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD;
  const time = t as number;
  const step = stepIndex(time);
  const o = BigInt(open);
  const k = BigInt(close);

  // The pending order fills at this candle's open only when this is the very next step.
  if (pending !== null && pending.asset === asset) {
    const p = pending;
    pending = null;
    if (time === p.t + STEP_MS) {
      traded = true;
      if (p.side === 'buy') {
        position = { asset, entry: o, peak: k, forced: p.forced };
        if (!p.forced) signalEntries += 1;
      } else {
        position = null;
        lastExitStep = step;
      }
    }
  }

  let h = closes.get(asset);
  if (h === undefined) closes.set(asset, (h = []));
  h.push(k);
  if (h.length > WINDOW + 8) h.splice(0, h.length - (WINDOW + 8));

  if (position !== null && position.asset === asset) {
    if (k > position.peak) position.peak = k;
    if (position.forced || k * 100n <= position.entry * 98n || k * 100n <= position.peak * 96n) {
      pending = { side: 'sell', asset, t: time, forced: false };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }
  if (position !== null || pending !== null) return HOLD;

  // Eligibility: with no filled trade yet, take one minimum-size round trip late in the window.
  if (!traded && step >= FORCE_STEP) {
    pending = { side: 'buy', asset, t: time, forced: true };
    return { action: 'buy', pct: BUY_PCT };
  }

  if (signalEntries >= MAX_ENTRIES || step > LAST_ENTRY_STEP || step - lastExitStep < COOLDOWN_STEPS) return HOLD;
  if (h.length < WINDOW + 1) return HOLD;
  const old = h[h.length - 1 - WINDOW]!;
  let sum = 0n;
  for (let i = h.length - WINDOW; i < h.length; i++) sum += h[i]!;
  if (k * BigInt(WINDOW) > sum && k * 1000n >= old * 1005n && k * BigInt(WINDOW) * 1000n <= sum * 1025n) {
    pending = { side: 'buy', asset, t: time, forced: false };
    return { action: 'buy', pct: BUY_PCT };
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
