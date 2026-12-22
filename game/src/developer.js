export function serializeDuelLogForExport(log) {
  return JSON.stringify(log, null, 2);
}

// Developer tools: export a duel log as JSON (download or copy), import
// a log back with strict validation so it can be loaded into the replay,
// and the reference text for the bot interface shown on the Developer
// tab.

import { hashDuelLog } from "./replay.js";

export const BOT_INTERFACE_DOC = [
  "A bot is a JavaScript object: { name, decide(state) }.",
  "decide(state) must return an integer bid, or null to pass.",
  "",
  "state fields (visible state only — the opponent's capacity is never included):",
  "  seed            duel seed (string, public)",
  "  leg             1 or 2 (seats swap in leg 2)",
  "  seat            \"A\" or \"B\" (Seat A wins ties)",
  "  orderIndex      0..29",
  "  ordersRemaining orders left in this leg, including the current one",
  "  size            current order size, 1..5 units",
  "  ceiling         current price ceiling, 8..28 points",
  "  costPerUnit     always 3",
  "  cost            3 * size",
  "  capacity        YOUR remaining capacity this leg (starts at 24)",
  "  history         public results of this leg so far",
  "",
  "Bid validity: integer, strictly above cost (3 * size), at or below",
  "the ceiling, and capacity >= size. Anything else is treated as a",
  "pass and the reason is recorded in the log. Lowest valid bid wins;",
  "Seat A wins ties. Winner profit = bid - 3 * size and spends `size`",
  "capacity. Each leg resets capacity to 24; total score is both legs.",
].join("\n");

export const EXAMPLE_BOT_CODE = [
  "const myBot = {",
  "  name: \"MyBot\",",
  "  decide(state) {",
  "    if (state.capacity < state.size) return null;   // truck too full",
  "    const rich = (state.ceiling - state.cost) / state.size >= 1.5;",
  "    if (!rich && state.ordersRemaining > 5) return null;",
  "    return Math.min(state.ceiling, state.cost + state.size);",
  "  },",
  "};",
  "// Add it to the roster in game/src/bots.js (MAIN_BOTS) and it joins",
  "// the arena pickers, the round-robin leaderboard and comparisons.",
].join("\n");

// Trigger a browser download of the log JSON. Returns the filename.
export function downloadDuelLog(log) {
  const text = serializeDuelLogForExport(log);
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "botarena-duel-" + log.seed + "-" + (log.hash || hashDuelLog(log)) + ".json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return link.download;
}

function fail(message) {
  return { ok: false, error: message };
}

function isIntegerIn(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

// Validate an imported duel log. Accepts the exported shape: seed, bot
// names, 30 orders, two legs of 30 order rows, totals and winner. When a
// hash is present it must match the recomputed hash.
export function parseImportedDuelLog(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch (error) {
    return fail("Not valid JSON: " + error.message);
  }
  if (!log || typeof log !== "object") return fail("Log must be a JSON object.");
  if (typeof log.seed !== "string" || log.seed.length === 0) return fail("Missing seed string.");
  if (!log.bots || typeof log.bots.first !== "string" || typeof log.bots.second !== "string") {
    return fail("Missing bots.first / bots.second names.");
  }
  if (!Array.isArray(log.orders) || log.orders.length !== 30) {
    return fail("orders must be an array of exactly 30 orders.");
  }
  for (const order of log.orders) {
    if (!isIntegerIn(order.size, 1, 5) || !isIntegerIn(order.ceiling, 8, 28)) {
      return fail("Every order needs size 1..5 and ceiling 8..28.");
    }
  }
  if (!Array.isArray(log.legs) || log.legs.length !== 2) {
    return fail("legs must contain exactly two legs.");
  }
  for (const leg of log.legs) {
    if (!Array.isArray(leg.orders) || leg.orders.length !== 30) {
      return fail("Each leg must contain exactly 30 order rows.");
    }
    for (const row of leg.orders) {
      if (!isIntegerIn(row.size, 1, 5) || !isIntegerIn(row.ceiling, 8, 28)) {
        return fail("Leg rows need size 1..5 and ceiling 8..28.");
      }
      if (!(row.winner === null || row.winner === "A" || row.winner === "B")) {
        return fail("Row winner must be \"A\", \"B\" or null.");
      }
      if (typeof row.profit !== "number" || typeof row.capacityA !== "number" ||
          typeof row.capacityB !== "number") {
        return fail("Rows need numeric profit, capacityA and capacityB.");
      }
    }
  }
  if (!log.totals || typeof log.totals.first !== "number" || typeof log.totals.second !== "number") {
    return fail("Missing numeric totals.first / totals.second.");
  }
  if (log.hash !== undefined) {
    const { hash, ...rest } = log;
    if (hash !== hashDuelLog(rest)) {
      return fail("Hash mismatch: this log was altered after export (expected " +
        hashDuelLog(rest) + ").");
    }
  }
  return { ok: true, log };
}
