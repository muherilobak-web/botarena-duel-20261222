# BotArena — a replayable duel arena for autonomous bots

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![make.fun rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/muherilobak-web/botarena-duel-20261222/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![make.fun reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/muherilobak-web/botarena-duel-20261222/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Two autonomous bots duel over 30 delivery orders generated from a seed.
Every duel is perfectly replayable: same seed + same bots = identical log
and identical short hash, shown big in the UI.

## Open the app

The app is plain static files in `game/` — no build step, no network
requests. Either open `game/index.html` in a desktop browser, or serve it:

```sh
bun run serve.ts        # then open http://localhost:8322/
```

Screenshot modes (deterministic, fixed seed): `?shot=arena`,
`?shot=replay`, `?shot=leaderboard`, `?shot=compare`.

## Rules

- A duel is exactly **30 delivery orders** from the seed: size 1–5 units,
  price ceiling 8–28 points.
- Each bot starts each leg with **24 capacity units**. The same order
  list is played twice with **seats swapped** and capacity reset; the
  total score is the sum of both legs. Higher total wins, equal is a draw.
- Per order, both bots see the size, ceiling and their **own** remaining
  capacity, then submit a hidden integer bid or pass.
- A bid is valid only if it is **strictly above cost** (3 points per
  unit), **at or below the ceiling**, and capacity is sufficient.
  Invalid bids count as a pass and the reason is shown and logged.
- **Lowest valid bid wins; Seat A wins every tie** (stated in the UI).
  The winner spends capacity equal to the order size and earns
  profit = bid − 3 × size. No valid bid → nobody wins the order.

## Screens

1. **Arena** — pick bots and seed, watch order by order with both bids
   revealed, capacity bars, running scores, conveyor queue,
   play/pause/step/speed (Space and arrow keys work too).
2. **Replay** — rebuild any finished duel from its seed (or take the
   last arena duel), step through both legs, and read the "why" panel
   explaining each order. Seed + log hash are displayed huge.
3. **Leaderboard** — round-robin of the 6 main bots (Taktik appears
   once, as v2). Every pair duels on 12 seeds; each duel already plays
   both seat orders. W/D/L, league points (3/1), average score, average
   profit per won order, capacity used, plus a head-to-head matrix.
4. **Version compare** — version X vs Y (default Taktik v1 vs v2)
   against the same three opponents on the same 20 seeds each: W/D/L and
   score deltas, total profit, and every order whose winner or bid
   changed. Includes a developer strip.
5. **Developer** — bot interface docs, example bot, export the duel log
   as JSON (download/copy), import a log (paste or file, validated
   including its hash) straight into Replay.

## Bot interface

A bot is a JavaScript object `{ name, decide(state) }`.
`decide(state)` returns an integer bid, or `null` to pass.

`state` (visible state only — the opponent's capacity is never included):

| Field | Meaning |
|---|---|
| `seed` | duel seed (string, public) |
| `leg` | 1 or 2 (seats swap in leg 2) |
| `seat` | `"A"` or `"B"` (Seat A wins ties) |
| `orderIndex` | 0..29 |
| `ordersRemaining` | orders left this leg, including the current one |
| `size` | current order size, 1..5 units |
| `ceiling` | current price ceiling, 8..28 points |
| `costPerUnit` | always 3 |
| `cost` | `3 * size` |
| `capacity` | **your** remaining capacity this leg (starts at 24) |
| `history` | public results of this leg so far |

Bots must be deterministic — no `Math.random`, no clock — so duels
replay exactly. The reference bot **Zufall-fix** shows how to be
pseudo-random yet replayable: it hashes the duel seed + order index.

Reference bots: **Sprint** (volume), **Marge** (margin guard),
**Taktik v2** (adaptive; v1 kept for comparison), **Zufall-fix**
(seeded pseudo-random), **Sparfuchs** (capacity hoarder), **Endspurt**
(passive early, aggressive late).

## Add your own bot

Add one object to `MAIN_BOTS` in `game/src/bots.js`:

```js
const myBot = {
  id: "mybot",
  name: "MyBot",
  icon: "★",
  color: "#ffb020",
  strategy: "One line describing the strategy.",
  decide(state) {
    if (state.capacity < state.size) return null;
    const rich = (state.ceiling - state.cost) / state.size >= 1.5;
    if (!rich && state.ordersRemaining > 5) return null;
    return Math.min(state.ceiling, state.cost + state.size);
  },
};
```

It immediately joins the arena pickers, the round-robin leaderboard and
the version comparisons.

## Duel log format

Export produces JSON with `seed`, `bots` (`first`/`second`), the 30
`orders`, two `legs` each with per-order rows (`bidA`, `bidB`, `validA`,
`reasonA`, `validB`, `reasonB`, `winner`, `winnerName`, `profit`,
`capacityA`, `capacityB`, `scoreA`, `scoreB`), `totals`, `winnerName`,
`draw`, and a 12-hex `hash` of the canonical log text. Import validates
the shape and ranges and recomputes the hash, so tampered logs are
rejected.

## Tests

```sh
node test-engine.mjs
```

Determinism (identical log + hash on rerun), invariants over 1,200 duels
(capacity never negative, profit = bid − 3×size, Seat A wins ties,
invalid bids become passes with reasons, totals = both legs),
leaderboard consistency, comparison diffs, and export/import
round-trip with tamper detection.

## Layout

- `game/index.html` + `game/src/` — the app (engine, bots, replay+hash,
  leaderboard, comparison, developer export/import, arena UI).
- `main.ts` — copies `game/` + `screenshots/` to `MAKEFUN_OUTPUT_DIR`
  (default `/output`) and writes `dossier.json` via the vendor helper.
- `serve.ts` — tiny static server for playtest/screenshots.
- `shots.json` — the four screenshots and their query strings.
- `test-engine.mjs` — engine test suite.

MIT licensed.
