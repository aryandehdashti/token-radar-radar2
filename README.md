# token-radar-radar2

A token launch radar: protocols whose token does not exist yet, ranked by the value their record implies, each with a concrete farm plan. Built for make.fun's "Build the best token launch radar" bounty.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/aryandehdashti/token-radar-radar2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/aryandehdashti/token-radar-radar2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

## What the entry does

`main.ts` reads the sealed snapshot, prices every pre-token protocol with the peer-anchored model in `lib/model.ts`, and writes the ranked board, the dashboard's data and the dossier:

```
node main.ts --input /input/snapshot.json
```

Node 22 or later, standard library only, no network.

## The model

A protocol's implied value is its TVL priced at the median mcap/TVL ratio of the trading tokens in its own category — what the market itself pays for a dollar of locked value in that kind of business — adjusted for momentum (the seven-day change in its TVL) and maturity (how long it has run with no token recorded). Every input is a figure the snapshot itself carries; no protocol name is hardcoded anywhere.

The dashboard shows the ranked board with sorting and filtering, a detail view per protocol with the full valuation arithmetic and a step-by-step farm plan with costs and times, and the live-token market table the peer ratios are anchored in. See [the bounty on make.fun](https://make.fun/bounty/token-radar-01).
