# GIO Token Launch Radar

Offline **tokenless / pre-token** DefiLlama protocol ranking for the make.fun bounty [token-radar-01](https://make.fun/bounty/token-radar-01) ("Build the Best Token Launch Radar").

Built by [@profit44](https://github.com/profit44) / Haven. Model id: **gio-radar-1.0**. MIT licensed.

> This repository mirrors the source-bundle entry submitted to make.fun. The graded snapshot on make.fun is sealed until the competition deadline; this public mirror is the author's own copy of the same commit history.

## What it does

1. **Discovery** — Classify every protocol in the sealed snapshot as token / pre-token / excluded (wrapped, staked, liquid-staking, bridge, CEX product classes). Watchlist protocols are kept even when exclusion rules would drop them.
2. **Tokenless value model** — Transparent, reproducible implied USD value for every pre-token row:
   ```
   implied = TVL × multiple × growth × age × completeness
   ```
   - **multiple** = exp(b0 + u_cat + β(lnTVL − m) + γ ln(chains)) — OLS on tokened peers; category residual shrunk by n/(n+k) toward the global median when the sample is small
   - **growth** = (1 + winsorised 7d change / 100)^0.5
   - **age** = 0.85 + 0.25 × min(years tracked, 3) / 3
   - **completeness** = 0.9 + 0.1 × share of available fields
   - Sensitivity (± factors) and a confidence score; values are positive and strictly ordered (deterministic $1 tiebreak).
3. **Launch intelligence** — Evidence (E) vs assumption (A) indicators: maturity, activity, category norm, readiness, risk, confidence.
4. **Farming plans** — 3–12 steps per row (cost, time, difficulty, wallet/chain, eligibility, risks). Unknown rewards labelled **UNCONFIRMED**. Low-cost chains preferred.
5. **Offline dashboard** — Dark neon-green financial-terminal UI (search, filters, ranked table, detail pages, methodology panel). No network at grade time; standard library only.

## How to run

Requires **Node.js 22.18+** (24+ is fine).

```bash
# From this repository (after you have the competition kit's sealed snapshot):
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node --experimental-strip-types main.ts \
  --input /path/to/token-radar-01-kit/input/snapshot.json
```

Outputs under `out/`:

- `board.json` — ranked pre-token board (100–4000 rows)
- `dossier.json` — official `buildDossier` artifact
- `dashboard/` — static offline page + `data.js`
- copies of `screenshots/`

`board.json` and `dossier.json` are **generated at run time** and are not committed (they depend on the sealed snapshot).

Two runs must be byte-identical. Typical wall time on the sealed snapshot is ~100–130 ms.

## Screenshots

| File | View |
|------|------|
| [`screenshots/1-board.jpg`](screenshots/1-board.jpg) | Radar overview / ranked board |
| [`screenshots/2-detail.jpg`](screenshots/2-detail.jpg) | Protocol detail |
| [`screenshots/3-filtered.jpg`](screenshots/3-filtered.jpg) | Filtered / search view |

## Layout

```
main.ts                 Entry point (Node 22)
lib/io.ts               Snapshot I/O + gate self-checks
dashboard/model.js      Shared model (program + page)
dashboard/app.js|css|index.html   Offline UI
vendor/makefun-board.ts Official board/dossier helpers
screenshots/            1360×900 JPGs
LICENSE                 MIT (SPDX)
.makefun/freshness.json Source-bundle drand anchor
```

## License

[MIT](LICENSE) — `SPDX-License-Identifier: MIT`
