export function listReferenceBots() {
  return MAIN_BOTS;
}

// The six deterministic reference bots, plus Taktik v1 which only appears
// in the version comparison. Every bot is a plain object:
//   { id, name, icon, color, strategy, decide(state) -> integer bid | null }
// `state` is the visible state built by the engine (own capacity only,
// never the opponent's). Returning null means pass. No bot uses
// Math.random or the clock, so every duel is perfectly replayable.

import { hashSeedToInteger } from "./engine.js";

function clampBid(bid, state) {
  if (state.capacity < state.size) return null;
  if (bid <= state.cost) return null;
  if (bid > state.ceiling) return null;
  return bid;
}

// Sprint: bids barely above cost on everything it can carry, chasing
// volume. It fills its truck early and earns thin profit per order.
const sprintBot = {
  id: "sprint",
  name: "Sprint",
  icon: "»",
  color: "#e8590c",
  strategy: "Bids ~1.1 points/unit over cost on everything it can carry — volume over margin.",
  decide(state) {
    return clampBid(state.cost + Math.max(1, Math.round(state.size * 1.1)), state);
  },
};

// Marge: protects a fixed margin of about 2.2 points per unit and only
// shades the bid down when the ceiling forces it to.
const margeBot = {
  id: "marge",
  name: "Marge",
  icon: "%",
  color: "#1971c2",
  strategy: "Guards a margin of ~2.2 points per unit; passes when the ceiling squeezes it.",
  decide(state) {
    if (state.capacity < state.size) return null;
    const target = Math.ceil(state.cost + 2.2 * state.size);
    if (target <= state.ceiling) return target;
    const profitPerUnit = (state.ceiling - state.cost) / state.size;
    if (profitPerUnit >= 1.2) return state.ceiling;
    return null;
  },
};

// Taktik v2 (the leaderboard version): prices each order by the profit
// per unit the ceiling allows and by scarcity — how much capacity is
// left compared with the orders still to come. It skips thin orders
// while better ones may still arrive, asks close to the ceiling on rich
// orders, and shades its price down late in the leg when leftover
// capacity would otherwise go to waste.
const taktikV2Bot = {
  id: "taktik-v2",
  name: "Taktik v2",
  icon: "◆",
  color: "#2f9e44",
  strategy: "Adaptive: skips thin orders, prices rich ones near the ceiling, shades late to use spare truck.",
  decide(state) {
    if (state.capacity < state.size) return null;
    const maxProfitPerUnit = (state.ceiling - state.cost) / state.size;
    const abundance = state.capacity / Math.max(1, state.ordersRemaining * 3);
    const lateLeg = state.ordersRemaining <= 5;
    if (maxProfitPerUnit < 1.6 && !lateLeg && abundance <= 1.0) return null;
    let targetPerUnit = Math.min(3.6, maxProfitPerUnit * 0.9);
    if (abundance > 1.0) targetPerUnit = Math.min(targetPerUnit, 1.2);
    if (lateLeg) targetPerUnit = Math.min(targetPerUnit, 0.8);
    const wanted = Math.round(state.cost + targetPerUnit * state.size);
    const bid = Math.min(wanted, state.ceiling);
    return clampBid(Math.max(bid, state.cost + 1), state);
  },
};

// Taktik v1 (comparison only): the older, cruder version. It looks only
// at its own remaining capacity in three coarse buckets and ignores both
// profit per unit and how many orders are left, so it overprices late
// orders and underprices rich early ones.
const taktikV1Bot = {
  id: "taktik-v1",
  name: "Taktik v1",
  icon: "◇",
  color: "#94d82d",
  strategy: "Older Taktik: coarse capacity buckets only — ignores orders left and profit per unit.",
  decide(state) {
    if (state.capacity < state.size) return null;
    let marginPerUnit;
    if (state.capacity > 16) marginPerUnit = 1.5;
    else if (state.capacity > 8) marginPerUnit = 2.5;
    else marginPerUnit = 3.5;
    const wanted = Math.ceil(state.cost + marginPerUnit * state.size);
    if (wanted > state.ceiling) return null;
    return clampBid(wanted, state);
  },
};

// Zufall-fix: pseudo-random but fully seeded. Its "random" margin comes
// from hashing the duel seed together with the order index and seat, so
// replays reproduce every bid exactly. About one order in ten it passes.
const zufallFixBot = {
  id: "zufall-fix",
  name: "Zufall-fix",
  icon: "⚄",
  color: "#7048e8",
  strategy: "Seeded pseudo-random margins (hash of seed + order index) — chaotic but replayable.",
  decide(state) {
    if (state.capacity < state.size) return null;
    const roll = hashSeedToInteger(
      "zufall:" + state.seed + ":" + state.orderIndex + ":" + state.seat + ":" + state.leg,
    ) / 4294967296;
    if (roll < 0.1) return null;
    const marginPerUnit = 0.4 + roll * 2.6;
    const wanted = Math.round(state.cost + marginPerUnit * state.size);
    return clampBid(Math.min(wanted, state.ceiling), state);
  },
};

// Sparfuchs: hoards capacity. It only bids when the ceiling leaves a
// thick profit (at least 2.4 points per unit) and then still asks for a
// healthy 2 points per unit.
const sparfuchsBot = {
  id: "sparfuchs",
  name: "Sparfuchs",
  icon: "▣",
  color: "#a61e4d",
  strategy: "Hoards capacity; only bids on thick-profit orders (≥2.4 points per unit at ceiling).",
  decide(state) {
    if (state.capacity < state.size) return null;
    const ceilingProfitPerUnit = (state.ceiling - state.cost) / state.size;
    if (ceilingProfitPerUnit < 2.4) return null;
    return clampBid(Math.ceil(state.cost + 2.0 * state.size), state);
  },
};

// Endspurt: nearly silent for the first 18 orders unless an order is
// very rich, then attacks the last 12 orders with low bids while rivals
// may already be out of capacity.
const endspurtBot = {
  id: "endspurt",
  name: "Endspurt",
  icon: "↯",
  color: "#0b7285",
  strategy: "Passive early, aggressive in the final 12 orders while rivals run out of truck.",
  decide(state) {
    if (state.capacity < state.size) return null;
    const ceilingProfitPerUnit = (state.ceiling - state.cost) / state.size;
    if (state.orderIndex < 18) {
      if (ceilingProfitPerUnit >= 3.0) {
        return clampBid(Math.ceil(state.cost + 2.0 * state.size), state);
      }
      return null;
    }
    return clampBid(state.cost + Math.max(1, Math.round(state.size * 0.8)), state);
  },
};

// The six bots on the leaderboard. Taktik appears once, as v2; v1 exists
// only for the version comparison.
export const MAIN_BOTS = [
  sprintBot,
  margeBot,
  taktikV2Bot,
  zufallFixBot,
  sparfuchsBot,
  endspurtBot,
];

export const ALL_BOTS = [...MAIN_BOTS, taktikV1Bot];

export function findBotById(id) {
  return ALL_BOTS.find((bot) => bot.id === id) || MAIN_BOTS[0];
}
