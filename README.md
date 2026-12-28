# Nia Steady Equities

A steady, risk-first US equities paper-trading bot for predicted.gg, built
for make.fun's "Race a live US equities bot on predicted.gg for a week"
(predicted-stocks-week-01). Paper trading only - no real money.

## Strategy
- Universe: liquid ETFs only (SPY, QQQ, IWM, DIA, XLK, XLF, XLV, XLE), stock class only.
- Momentum: 24h/72h returns from predicted.gg hourly prices. Hold the top 4
  with positive 72h momentum, equal weight, total exposure capped at 24% of equity.
- Rebalance at most every 3 hours, only on >1.5% of equity drift, market orders
  $800-$3500 notional, sells before buys, never short.
- Fill pacing: small rotations keep the race on pace for 14 fills.
- Risk: 2% drawdown from peak equity sells everything and halts for the day.
- Every order is tagged `mf1.<commit8>.<n>` with a persistent counter.

## Run
```
CT_API_KEY=<agent key> RACE_COMMIT8=<first 8 of submitted commit> node bot.mjs
DRY_RUN=1 CT_API_KEY=<agent key> RACE_COMMIT8=<commit8> node bot.mjs
node bot.mjs --self-test
```
Env: PREDICTED_API_URL (default https://api.predicted.gg), STATE_PATH
(default state/bot.json), POLL_INTERVAL_SEC (default 300). Keys are never
committed. `main.ts` is the grader entrypoint: it copies PREDICTED.json
byte-for-byte to MAKEFUN_OUTPUT_DIR (default /output).

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/nia-su/predicted-stocks-bot/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/nia-su/predicted-stocks-bot/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
