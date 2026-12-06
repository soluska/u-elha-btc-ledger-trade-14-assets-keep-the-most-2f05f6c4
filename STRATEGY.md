# Strategy

The score is final BTC times one minus the worst drawdown, so a loss hurts twice: it lowers
the final balance and deepens the drawdown the balance is multiplied by. Fees (0.3% a trade)
punish churn the same way. This bot therefore protects the starting 1 BTC first and only risks
a small, confirmed slice of it.

## Rules

- **One position at a time, minimum size.** Every buy is 20% of total holdings, the smallest
  the market allows, in a single asset (ETH, SOL or RAY, whichever signals first). Even a 10%
  fall in that asset costs about 2% of equity before the exit rules act.
- **Entry needs an 8-hour uptrend.** With 32 steps of history for an asset, the bot buys when
  the close is above its 32-step average, at least 0.5% above the close 32 steps earlier, and
  no more than 2.5% above that average, so it does not chase a climax. Both tests are exact integer comparisons on the pBTC prices. No entry is taken after step
  200, at most two signal entries are taken in the whole window, and entries are at least 32
  steps apart after an exit, so the bot cannot churn through fees.
- **Exit cuts the loss, trails the gain.** A position is sold in full when a close falls to
  98% of its fill price (a 2% stop) or to 96% of the highest close since entry (a 4% trailing
  stop). Otherwise it is held; a position still open at the end is settled by the market's
  closing sale.
- **One forced round trip only if needed.** An entry with no filled trade ranks below every
  entry that traded. If nothing has filled by step 240, the bot buys 20% on the next line and
  sells it on the following line of that asset: two minimum trades, one step of exposure,
  about 0.12% of equity in fees if the price is flat. If that buy is rejected (no candle at
  the next step), it retries on later lines.

## Tracking

The bot receives no balance feed, so it tracks its own orders. An order fills at the open of
the asset's next candle when that candle closes exactly one step later; that open becomes the
entry price. A later next candle means the order was rejected. A 20% buy while flat is always
affordable and a 100% sell always closes the position, so this tracking needs no balance
simulation.

## Determinism

All decisions use BigInt comparisons on the input prices and step counts derived from the
input times. There is no float, clock, randomness or network use, so repeated runs on the
same candles produce identical answers.
