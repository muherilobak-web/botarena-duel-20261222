// BotArena engine tests. Run: node test-engine.mjs
// Covers determinism, invariants over many seeds, tie rule, invalid-bid
// handling, two-leg totals, leaderboard consistency and comparison diffs.

import { runDuel, generateOrders, validateBid, COST_PER_UNIT } from "./game/src/engine.js";
import { MAIN_BOTS, ALL_BOTS, findBotById } from "./game/src/bots.js";
import { withLogHash, hashDuelLog, explainOrderOutcome, flattenDuelSteps } from "./game/src/replay.js";
import { computeLeagueTable } from "./game/src/leaderboard.js";
import { runVersionComparison } from "./game/src/comparison.js";
import { parseImportedDuelLog, serializeDuelLogForExport } from "./game/src/developer.js";

let checks = 0;
let failures = 0;
function check(condition, label) {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.error("FAIL:", label);
  }
}

// --- Order generation shape ---
for (const seed of ["BOTARENA-7", "alpha", 42, "seed-xyz"]) {
  const orders = generateOrders(seed);
  check(orders.length === 30, "30 orders for seed " + seed);
  check(orders.every((o) => o.size >= 1 && o.size <= 5), "sizes 1..5 for " + seed);
  check(orders.every((o) => o.ceiling >= 8 && o.ceiling <= 28), "ceilings 8..28 for " + seed);
}
check(
  JSON.stringify(generateOrders("same")) === JSON.stringify(generateOrders("same")),
  "same seed -> same orders",
);
check(
  JSON.stringify(generateOrders("same")) !== JSON.stringify(generateOrders("different")),
  "different seed -> different orders",
);

// --- Determinism: identical log + hash on rerun ---
const sprint = findBotById("sprint");
const taktikV2 = findBotById("taktik-v2");
const run1 = withLogHash(runDuel(sprint, taktikV2, "BOTARENA-7"));
const run2 = withLogHash(runDuel(sprint, taktikV2, "BOTARENA-7"));
check(JSON.stringify(run1) === JSON.stringify(run2), "same seed+bots -> identical log");
check(run1.hash === run2.hash && /^[0-9a-f]{12}$/.test(run1.hash), "stable 12-hex hash: " + run1.hash);
console.log("Example duel Sprint vs Taktik v2, seed BOTARENA-7: hash", run1.hash,
  "totals", run1.totals, "winner", run1.winnerName);

// --- Invariants over many seeds and every bot pairing ---
let duelsTested = 0;
let tiesSeen = 0;
let invalidSeen = 0;
for (let i = 0; i < MAIN_BOTS.length; i++) {
  for (let j = 0; j < MAIN_BOTS.length; j++) {
    if (i === j) continue;
    for (let s = 0; s < 40; s++) {
      const log = runDuel(MAIN_BOTS[i], MAIN_BOTS[j], "invariant-" + s);
      duelsTested += 1;
      check(log.legs.length === 2, "two legs");
      check(log.legs[0].seatA === log.bots.first && log.legs[1].seatA === log.bots.second,
        "seats swapped in leg 2");
      let sumFirst = 0;
      let sumSecond = 0;
      for (const leg of log.legs) {
        let capA = 24;
        let capB = 24;
        let scoreA = 0;
        let scoreB = 0;
        for (const row of leg.orders) {
          check(row.capacityA >= 0 && row.capacityB >= 0, "capacity never negative");
          if (row.winner === "A") {
            check(row.validA, "winner A bid valid");
            check(row.profit === row.bidA - COST_PER_UNIT * row.size, "profit A = bid - 3*size");
            capA -= row.size;
            scoreA += row.profit;
            if (leg.leg === 1) sumFirst += row.profit; else sumSecond += row.profit;
          } else if (row.winner === "B") {
            check(row.validB, "winner B bid valid");
            check(row.profit === row.bidB - COST_PER_UNIT * row.size, "profit B = bid - 3*size");
            capB -= row.size;
            scoreB += row.profit;
            if (leg.leg === 1) sumSecond += row.profit; else sumFirst += row.profit;
          } else {
            check(row.profit === 0, "no winner -> no profit");
            check(!row.validA && !row.validB, "no winner -> no valid bid");
          }
          if (row.validA && row.validB) {
            if (row.bidA === row.bidB) {
              tiesSeen += 1;
              check(row.winner === "A", "tie goes to Seat A");
            } else {
              check(row.winner === (row.bidA < row.bidB ? "A" : "B"), "lowest valid bid wins");
            }
          }
          if (!row.validA && row.reasonA !== "pass") invalidSeen += 1;
          if (!row.validB && row.reasonB !== "pass") invalidSeen += 1;
          check(row.capacityA === capA && row.capacityB === capB, "capacity bookkeeping");
          check(row.scoreA === scoreA && row.scoreB === scoreB, "running score bookkeeping");
        }
        check(leg.scoreA === scoreA && leg.scoreB === scoreB, "leg scores");
      }
      check(log.totals.first === sumFirst && log.totals.second === sumSecond,
        "totals = sum of both legs");
      const expectedWinner = sumFirst > sumSecond ? log.bots.first
        : sumSecond > sumFirst ? log.bots.second : null;
      check(log.winnerName === expectedWinner && log.draw === (expectedWinner === null),
        "winner/draw from totals");
    }
  }
}
console.log("Invariant duels tested:", duelsTested, "| ties seen:", tiesSeen,
  "| invalid (non-pass) bids seen:", invalidSeen);

// --- Bid validation rules, incl. invalid treated as pass with reason ---
check(validateBid(null, 2, 20, 24).reason === "pass", "null = pass");
check(validateBid(6, 2, 20, 24).reason === "at-or-below-cost", "bid == cost invalid");
check(validateBid(5, 2, 20, 24).reason === "at-or-below-cost", "bid < cost invalid");
check(validateBid(21, 2, 20, 24).reason === "above-ceiling", "bid > ceiling invalid");
check(validateBid(10, 5, 28, 4).reason === "insufficient-capacity", "capacity < size invalid");
check(validateBid(10.5, 2, 20, 24).reason === "not-integer", "non-integer invalid");
check(validateBid(7, 2, 20, 24).valid === true, "cost+1 valid");
check(validateBid(20, 2, 20, 24).valid === true, "bid == ceiling valid");

// A rogue bot that always bids illegally must never win an order.
const rogue = { name: "Rogue", decide: () => 999 };
const rogueLog = runDuel(rogue, sprint, "rogue-seed");
check(rogueLog.totals.first === 0, "rogue bot scores 0");
check(rogueLog.legs.every((leg) => leg.orders.every(
  (row) => row.winnerName !== "Rogue" &&
    (leg.seatA === "Rogue" ? row.reasonA : row.reasonB) === "above-ceiling",
)), "rogue bids recorded invalid above-ceiling in both seats");

// Tie-forcing bots: identical bids -> Seat A wins every contested order,
// so each bot wins exactly the leg where it sits in Seat A.
const twin = (name) => ({ name, decide: (s) => (s.capacity >= s.size && s.cost + 1 <= s.ceiling ? s.cost + 1 : null) });
const tieLog = runDuel(twin("TwinOne"), twin("TwinTwo"), "tie-seed");
check(tieLog.legs.every((leg) => leg.orders.every(
  (r) => !(r.validA && r.validB && r.bidA === r.bidB) || r.winner === "A",
)), "every equal-bid order goes to Seat A");
check(tieLog.draw === true, "identical twins draw over swapped seats");

// Bots never see opponent capacity.
let sawOpponentCapacity = false;
const spy = {
  name: "Spy",
  decide: (s) => {
    if ("opponentCapacity" in s || "capacityB" in s || "capacityA" in s) sawOpponentCapacity = true;
    return null;
  },
};
runDuel(spy, sprint, "spy-seed");
check(!sawOpponentCapacity, "visible state has no opponent capacity");

// --- Replay explanations mention the deciding rule ---
const steps = flattenDuelSteps(run1);
check(steps.length === 60, "60 replay steps");
check(steps.every((step) => explainOrderOutcome(step).length > 40), "every step explained");

// --- Leaderboard consistency ---
const league = computeLeagueTable(MAIN_BOTS, 12);
check(league.duelsPlayed === 15 * 12, "180 league duels");
for (const row of league.rows) {
  check(row.played === 5 * 12, row.bot.name + " played 60");
  check(row.wins + row.draws + row.losses === row.played, row.bot.name + " W+D+L = played");
  check(row.points === row.wins * 3 + row.draws, row.bot.name + " points = 3W + D");
}
const totalWins = league.rows.reduce((n, r) => n + r.wins, 0);
const totalLosses = league.rows.reduce((n, r) => n + r.losses, 0);
const totalDraws = league.rows.reduce((n, r) => n + r.draws, 0);
check(totalWins === totalLosses, "league wins = losses");
check(totalDraws % 2 === 0, "league draws counted twice");
for (let i = 1; i < league.rows.length; i++) {
  const prev = league.rows[i - 1];
  const cur = league.rows[i];
  check(prev.points > cur.points ||
    (prev.points === cur.points && prev.averageScore >= cur.averageScore),
    "sorted by points then avg score");
}
console.log("Leaderboard:", league.rows.map((r) =>
  `${r.bot.name} ${r.points}pts ${r.wins}-${r.draws}-${r.losses} avg ${r.averageScore.toFixed(1)}`).join(" | "));

// --- Version comparison finds changed orders ---
const comparison = runVersionComparison(
  findBotById("taktik-v1"), findBotById("taktik-v2"),
  ["sprint", "marge", "sparfuchs"].map(findBotById), 20,
);
check(comparison.x.played === 60 && comparison.y.played === 60, "60 duels per version");
check(comparison.changedOrders.length > 0,
  "comparison finds changed orders: " + comparison.changedOrders.length);
check(comparison.changedOrders.every((c) => c.seed && c.leg >= 1 && c.order >= 1),
  "changed orders carry seed/leg/order");
console.log("Taktik v1 avg", comparison.x.averageScore.toFixed(2),
  "W-D-L", comparison.x.wins, comparison.x.draws, comparison.x.losses,
  "| v2 avg", comparison.y.averageScore.toFixed(2),
  "W-D-L", comparison.y.wins, comparison.y.draws, comparison.y.losses,
  "| changed orders", comparison.changedOrders.length);

// --- Export / import round-trip + tamper detection ---
const exported = serializeDuelLogForExport(run1);
const imported = parseImportedDuelLog(exported);
check(imported.ok === true, "exported log imports cleanly");
check(imported.ok && hashDuelLog(imported.log) !== undefined, "imported log hashable");
const tampered = JSON.parse(exported);
tampered.totals.first += 1;
check(parseImportedDuelLog(JSON.stringify(tampered)).ok === false, "tampered log rejected (hash)");
check(parseImportedDuelLog("{nope").ok === false, "broken JSON rejected");
check(parseImportedDuelLog("{}").ok === false, "empty object rejected");
check(ALL_BOTS.length === 7 && MAIN_BOTS.length === 6, "6 main bots + Taktik v1");

console.log(`\n${checks} checks, ${failures} failures`);
if (failures > 0) process.exit(1);
console.log("ALL ENGINE TESTS PASSED");
