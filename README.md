# token-radar-radar2

A token launch radar for make.fun's token-radar-01 bounty: protocols whose token does not exist yet, ranked by an implied value peer-anchored in the market's own mcap/TVL pricing of each category's trading tokens, with a concrete costed farm plan for every row.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/aryandehdashti/token-radar-radar2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/aryandehdashti/token-radar-radar2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

## Run

```
node main.ts --input /input/snapshot.json
```

Reads the sealed snapshot, writes `/output/board.json`, `/output/data.js`, copies `dashboard/` and `screenshots/`, and writes `/output/dossier.json`. Node 22+, standard library only.

## The model

Implied value = TVL × median mcap/TVL of the protocol's own category's trading peers × momentum (7-day TVL change) × maturity (age run with no token recorded). Every figure comes from the snapshot itself; no protocol name is hardcoded. See [the bounty on make.fun](https://make.fun/bounty/token-radar-01).
