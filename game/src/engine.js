export function describeDuelRules() {
  return {
    ordersPerDuel: ORDERS_PER_DUEL,
    capacityPerLeg: CAPACITY_PER_LEG,
    costPerUnit: COST_PER_UNIT,
    tieRule: "Seat A wins every tie",
  };
}

// BotArena duel engine.
//
// A duel is exactly 30 delivery orders generated from a seed. The same
// order list is played twice: leg 1 with the first bot in Seat A, leg 2
// with the seats swapped and capacity reset. Each bot starts every leg
// with 24 capacity units. For every order both bots secretly submit an
// integer bid (or pass). A bid is valid only when it is strictly above
// the bot's cost (3 points per unit), at or below the price ceiling, and
// the bot still has enough capacity for the order size. Invalid bids are
// treated as a pass and the reason is recorded. The lowest valid bid
// wins; Seat A wins ties. The winner spends capacity equal to the order
// size and earns profit = bid - 3 * size. Total score is the sum of both
// legs; the higher total wins, equal totals are a draw.
//
// Everything here is deterministic: the same seed and the same bots
// always produce a byte-identical log. No Math.random, no clock.

export const ORDERS_PER_DUEL = 30;
export const CAPACITY_PER_LEG = 24;
export const COST_PER_UNIT = 3;
export const MIN_ORDER_SIZE = 1;
export const MAX_ORDER_SIZE = 5;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;

// Turn any seed (text or number) into a 32-bit unsigned integer using
// FNV-1a over the seed's string form, so "42" and 42 behave the same.
export function hashSeedToInteger(seed) {
  const text = String(seed);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// Small deterministic PRNG (mulberry32). Given the same starting integer
// it always yields the same stream of numbers in [0, 1).
export function createSeededRandom(seed) {
  let state = hashSeedToInteger(seed) || 0x9e3779b9;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Generate the 30 delivery orders for a seed: size 1-5 units, price
// ceiling 8-28 points.
export function generateOrders(seed) {
  const nextRandom = createSeededRandom("botarena-orders:" + String(seed));
  const orders = [];
  for (let index = 0; index < ORDERS_PER_DUEL; index++) {
    const size = MIN_ORDER_SIZE + Math.floor(nextRandom() * (MAX_ORDER_SIZE - MIN_ORDER_SIZE + 1));
    const ceiling = MIN_CEILING + Math.floor(nextRandom() * (MAX_CEILING - MIN_CEILING + 1));
    orders.push({ index, size, ceiling });
  }
  return orders;
}

// Check one submitted bid. Returns { valid, reason } where reason is a
// short machine-readable code; the UI turns it into a sentence.
export function validateBid(bid, size, ceiling, capacity) {
  if (bid === null || bid === undefined) {
    return { valid: false, reason: "pass" };
  }
  if (typeof bid !== "number" || !Number.isInteger(bid)) {
    return { valid: false, reason: "not-integer" };
  }
  if (capacity < size) {
    return { valid: false, reason: "insufficient-capacity" };
  }
  if (bid <= COST_PER_UNIT * size) {
    return { valid: false, reason: "at-or-below-cost" };
  }
  if (bid > ceiling) {
    return { valid: false, reason: "above-ceiling" };
  }
  return { valid: true, reason: "ok" };
}

export function explainBidReason(reason) {
  switch (reason) {
    case "ok": return "valid bid";
    case "pass": return "passed (no bid)";
    case "not-integer": return "invalid: bid is not an integer";
    case "at-or-below-cost": return "invalid: bid is not above cost (3 per unit)";
    case "above-ceiling": return "invalid: bid exceeds the price ceiling";
    case "insufficient-capacity": return "invalid: not enough capacity left";
    default: return reason;
  }
}

// The visible state handed to a bot for one order. It deliberately does
// NOT contain the opponent's capacity. `history` is the public record of
// this leg so far (both bids were revealed after every order).
export function buildVisibleState(context) {
  return {
    seed: context.seed,
    leg: context.leg,
    seat: context.seat,
    orderIndex: context.order.index,
    ordersRemaining: ORDERS_PER_DUEL - context.order.index,
    size: context.order.size,
    ceiling: context.order.ceiling,
    costPerUnit: COST_PER_UNIT,
    cost: COST_PER_UNIT * context.order.size,
    capacity: context.capacity,
    history: context.history.slice(),
  };
}

function askBot(bot, state) {
  try {
    const bid = bot.decide(state);
    return bid === undefined ? null : bid;
  } catch (error) {
    return null;
  }
}

// Play one leg: seatBotA sits in Seat A (wins ties), seatBotB in Seat B.
export function playLeg(seed, legNumber, seatBotA, seatBotB, orders) {
  let capacityA = CAPACITY_PER_LEG;
  let capacityB = CAPACITY_PER_LEG;
  let scoreA = 0;
  let scoreB = 0;
  const history = [];
  const rows = [];

  for (const order of orders) {
    const bidA = askBot(seatBotA, buildVisibleState({
      seed, leg: legNumber, seat: "A", order, capacity: capacityA, history,
    }));
    const bidB = askBot(seatBotB, buildVisibleState({
      seed, leg: legNumber, seat: "B", order, capacity: capacityB, history,
    }));

    const checkA = validateBid(bidA, order.size, order.ceiling, capacityA);
    const checkB = validateBid(bidB, order.size, order.ceiling, capacityB);

    let winner = null;
    if (checkA.valid && checkB.valid) {
      winner = bidA <= bidB ? "A" : "B"; // Seat A wins ties.
    } else if (checkA.valid) {
      winner = "A";
    } else if (checkB.valid) {
      winner = "B";
    }

    let profit = 0;
    if (winner === "A") {
      profit = bidA - COST_PER_UNIT * order.size;
      capacityA -= order.size;
      scoreA += profit;
    } else if (winner === "B") {
      profit = bidB - COST_PER_UNIT * order.size;
      capacityB -= order.size;
      scoreB += profit;
    }

    const row = {
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      bidA,
      bidB,
      validA: checkA.valid,
      reasonA: checkA.reason,
      validB: checkB.valid,
      reasonB: checkB.reason,
      winner,
      winnerName: winner === "A" ? seatBotA.name : winner === "B" ? seatBotB.name : null,
      profit,
      capacityA,
      capacityB,
      scoreA,
      scoreB,
    };
    rows.push(row);
    history.push({
      index: row.index, size: row.size, ceiling: row.ceiling,
      bidA: row.bidA, bidB: row.bidB, winner: row.winner, profit: row.profit,
    });
  }

  return {
    leg: legNumber,
    seatA: seatBotA.name,
    seatB: seatBotB.name,
    orders: rows,
    scoreA,
    scoreB,
    capacityLeftA: capacityA,
    capacityLeftB: capacityB,
  };
}

// Run a full duel between two bots ({ name, decide }) on a seed and
// return the complete log. Leg 2 swaps the seats and resets capacity.
export function runDuel(botFirst, botSecond, seed) {
  const orders = generateOrders(seed);
  const leg1 = playLeg(seed, 1, botFirst, botSecond, orders);
  const leg2 = playLeg(seed, 2, botSecond, botFirst, orders);

  const totalFirst = leg1.scoreA + leg2.scoreB;
  const totalSecond = leg1.scoreB + leg2.scoreA;
  const winnerName = totalFirst > totalSecond
    ? botFirst.name
    : totalSecond > totalFirst
      ? botSecond.name
      : null;

  return {
    version: 1,
    seed: String(seed),
    bots: { first: botFirst.name, second: botSecond.name },
    orders,
    legs: [leg1, leg2],
    totals: { first: totalFirst, second: totalSecond },
    winnerName,
    draw: winnerName === null,
  };
}
