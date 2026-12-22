export function runRoundRobinLeague(bots, seedsPerPair) {
  return computeLeagueTable(bots, seedsPerPair);
}

// Round-robin leaderboard. Every pair of bots duels on several seeds
// (12 by default). Each duel already plays both seat orders — leg 2
// swaps Seat A/B and resets capacity — so seat advantage is balanced
// inside every duel. League points: 3 for a win, 1 for a draw. The
// table is sorted by points, then by average score.

import { runDuel } from "./engine.js";

export const LEAGUE_SEEDS_PER_PAIR = 12;

export function leagueSeed(pairIndex, seedIndex) {
  return "league-" + pairIndex + "-" + (seedIndex + 1);
}

function emptyRecord(bot) {
  return {
    bot,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    points: 0,
    totalScore: 0,
    totalProfitOrders: 0,
    ordersWon: 0,
    capacityUsed: 0,
    capacityOffered: 0,
  };
}

function accumulate(record, log, isFirst) {
  const myTotal = isFirst ? log.totals.first : log.totals.second;
  const theirTotal = isFirst ? log.totals.second : log.totals.first;
  record.played += 1;
  record.totalScore += myTotal;
  if (myTotal > theirTotal) {
    record.wins += 1;
    record.points += 3;
  } else if (myTotal === theirTotal) {
    record.draws += 1;
    record.points += 1;
  } else {
    record.losses += 1;
  }
  for (const leg of log.legs) {
    const mySeat = (leg.leg === 1) === isFirst ? "A" : "B";
    record.capacityOffered += 24;
    record.capacityUsed += 24 - (mySeat === "A" ? leg.capacityLeftA : leg.capacityLeftB);
    for (const row of leg.orders) {
      if (row.winner === mySeat) {
        record.ordersWon += 1;
        record.totalProfitOrders += row.profit;
      }
    }
  }
}

// Returns { rows, matrix, duelsPlayed, seedsPerPair } where matrix is a
// map "botIdA|botIdB" -> { winsA, draws, winsB } from A's perspective.
export function computeLeagueTable(bots, seedsPerPair) {
  const perPair = seedsPerPair || LEAGUE_SEEDS_PER_PAIR;
  const records = new Map(bots.map((bot) => [bot.id, emptyRecord(bot)]));
  const matrix = {};
  let pairIndex = 0;
  let duelsPlayed = 0;

  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      const botA = bots[i];
      const botB = bots[j];
      const cell = { winsA: 0, draws: 0, winsB: 0 };
      for (let s = 0; s < perPair; s++) {
        const log = runDuel(botA, botB, leagueSeed(pairIndex, s));
        duelsPlayed += 1;
        accumulate(records.get(botA.id), log, true);
        accumulate(records.get(botB.id), log, false);
        if (log.draw) cell.draws += 1;
        else if (log.winnerName === botA.name) cell.winsA += 1;
        else cell.winsB += 1;
      }
      matrix[botA.id + "|" + botB.id] = cell;
      matrix[botB.id + "|" + botA.id] = { winsA: cell.winsB, draws: cell.draws, winsB: cell.winsA };
      pairIndex += 1;
    }
  }

  const rows = [...records.values()].map((record) => ({
    ...record,
    averageScore: record.played ? record.totalScore / record.played : 0,
    profitPerWonOrder: record.ordersWon ? record.totalProfitOrders / record.ordersWon : 0,
    capacityUsePercent: record.capacityOffered
      ? Math.round((100 * record.capacityUsed) / record.capacityOffered)
      : 0,
  }));
  rows.sort((a, b) => b.points - a.points || b.averageScore - a.averageScore);

  return { rows, matrix, duelsPlayed, seedsPerPair: perPair };
}
