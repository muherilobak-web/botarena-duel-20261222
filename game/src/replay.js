export function hashDuelLog(log) {
  return shortHashOfText(canonicalLogText(log));
}

// Replay support: a stable canonical text form of a duel log, a short
// hash of it (shown big in the UI so a screenshot identifies the exact
// duel), a flattened step list across both legs, and a plain-language
// explanation of why each order was won or lost.

import { explainBidReason } from "./engine.js";

// Stable JSON: object keys sorted at every level, so the same log always
// produces the same text regardless of how it was constructed or parsed.
export function canonicalLogText(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalLogText).join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalLogText(value[key])).join(",") + "}";
}

// Two independent 32-bit string hashes (FNV-1a and djb2) combined into a
// 12-hex-character fingerprint.
export function shortHashOfText(text) {
  let fnv = 0x811c9dc5;
  let djb = 5381;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    fnv ^= code;
    fnv = Math.imul(fnv, 0x01000193);
    djb = (Math.imul(djb, 33) ^ code) >>> 0;
  }
  const fnvHex = (fnv >>> 0).toString(16).padStart(8, "0");
  const djbHex = (djb >>> 0).toString(16).padStart(8, "0");
  return (fnvHex + djbHex).slice(0, 12);
}

// Attach the hash to a log (returns a new object; the original is kept).
export function withLogHash(log) {
  const { hash, ...rest } = log;
  return { ...rest, hash: hashDuelLog(rest) };
}

// Flatten both legs into one step list of 60 entries for step-through
// replay and for the arena playback.
export function flattenDuelSteps(log) {
  const steps = [];
  for (const leg of log.legs) {
    for (const row of leg.orders) {
      steps.push({ leg: leg.leg, seatA: leg.seatA, seatB: leg.seatB, row });
    }
  }
  return steps;
}

function bidText(bid) {
  return bid === null || bid === undefined ? "pass" : String(bid);
}

// Explain, in one or two sentences, why this order ended the way it did.
export function explainOrderOutcome(step) {
  const { row, seatA, seatB } = step;
  const parts = [];
  parts.push(
    "Order #" + (row.index + 1) + ": " + row.size + " units, ceiling " + row.ceiling +
    ", cost " + 3 * row.size + ". " +
    seatA + " (Seat A) bid " + bidText(row.bidA) + ", " +
    seatB + " (Seat B) bid " + bidText(row.bidB) + ".",
  );

  if (!row.validA) parts.push(seatA + ": " + explainBidReason(row.reasonA) + ".");
  if (!row.validB) parts.push(seatB + ": " + explainBidReason(row.reasonB) + ".");

  if (row.winner === null) {
    parts.push("No valid bid, so nobody wins this order and no capacity is spent.");
  } else if (row.validA && row.validB && row.bidA === row.bidB) {
    parts.push(
      "Both bids are valid and equal at " + row.bidA +
      ", so Seat A wins the tie: " + row.winnerName + " takes it for profit " + row.profit + ".",
    );
  } else if (row.validA && row.validB) {
    parts.push(
      "Lowest valid bid wins: " + row.winnerName + " bid " +
      (row.winner === "A" ? row.bidA : row.bidB) + " against " +
      (row.winner === "A" ? row.bidB : row.bidA) +
      ", earning profit " + row.profit + " and spending " + row.size + " capacity.",
    );
  } else {
    parts.push(
      "Only " + row.winnerName + " submitted a valid bid, so it wins unopposed " +
      "for profit " + row.profit + ", spending " + row.size + " capacity.",
    );
  }
  return parts.join(" ");
}

// One-line verdict for the whole duel.
export function explainDuelVerdict(log) {
  const { first, second } = log.bots;
  if (log.draw) {
    return "Draw: " + first + " " + log.totals.first + " — " + log.totals.second + " " + second + ".";
  }
  const loserName = log.winnerName === first ? second : first;
  const winnerTotal = log.winnerName === first ? log.totals.first : log.totals.second;
  const loserTotal = log.winnerName === first ? log.totals.second : log.totals.first;
  return log.winnerName + " beats " + loserName + " " + winnerTotal + " — " + loserTotal +
    " over two legs (seats swapped, capacity reset).";
}
