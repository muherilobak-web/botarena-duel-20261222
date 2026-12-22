export function compareBotVersions(versionX, versionY, opponents, seedsPerOpponent) {
  return runVersionComparison(versionX, versionY, opponents, seedsPerOpponent);
}

// Version comparison: bot version X and version Y each face the same
// three opponents on the same seeds (20 seeds per opponent by default).
// Because the engine is deterministic, every difference in outcome is
// caused by the version change alone. The result lists every order
// whose outcome changed between the X duel and the Y duel.

import { runDuel } from "./engine.js";

export const COMPARISON_SEEDS_PER_OPPONENT = 20;

export function comparisonSeed(opponentIndex, seedIndex) {
  return "compare-" + opponentIndex + "-" + (seedIndex + 1);
}

function emptyVersionStats() {
  return { played: 0, wins: 0, draws: 0, losses: 0, totalScore: 0, totalProfit: 0 };
}

function accumulateVersion(stats, log) {
  stats.played += 1;
  stats.totalScore += log.totals.first;
  stats.totalProfit += log.totals.first;
  if (log.draw) stats.draws += 1;
  else if (log.winnerName === log.bots.first) stats.wins += 1;
  else stats.losses += 1;
}

// In a comparison duel the version bot is always "first", so in leg 1 it
// sits in Seat A and in leg 2 in Seat B. Map a row's winner seat to a
// stable label: "version", "opponent", or "none".
function outcomeLabel(row, legNumber) {
  if (row.winner === null) return "none";
  const versionSeat = legNumber === 1 ? "A" : "B";
  return row.winner === versionSeat ? "version" : "opponent";
}

function versionBid(row, legNumber) {
  return legNumber === 1 ? row.bidA : row.bidB;
}

function collectChangedOrders(opponent, seed, logX, logY, changed) {
  for (let legIndex = 0; legIndex < 2; legIndex++) {
    const legNumber = legIndex + 1;
    const rowsX = logX.legs[legIndex].orders;
    const rowsY = logY.legs[legIndex].orders;
    for (let i = 0; i < rowsX.length; i++) {
      const before = outcomeLabel(rowsX[i], legNumber);
      const after = outcomeLabel(rowsY[i], legNumber);
      const bidBefore = versionBid(rowsX[i], legNumber);
      const bidAfter = versionBid(rowsY[i], legNumber);
      if (before !== after || bidBefore !== bidAfter) {
        changed.push({
          opponent: opponent.name,
          seed,
          leg: legNumber,
          order: rowsX[i].index + 1,
          size: rowsX[i].size,
          ceiling: rowsX[i].ceiling,
          winnerBefore: before,
          winnerAfter: after,
          bidBefore,
          bidAfter,
        });
      }
    }
  }
}

// Returns per-version totals, per-opponent breakdowns, and the list of
// orders whose winner or version bid changed.
export function runVersionComparison(versionX, versionY, opponents, seedsPerOpponent) {
  const perOpponent = seedsPerOpponent || COMPARISON_SEEDS_PER_OPPONENT;
  const statsX = emptyVersionStats();
  const statsY = emptyVersionStats();
  const perOpponentRows = [];
  const changedOrders = [];

  opponents.forEach((opponent, opponentIndex) => {
    const rowX = emptyVersionStats();
    const rowY = emptyVersionStats();
    for (let s = 0; s < perOpponent; s++) {
      const seed = comparisonSeed(opponentIndex, s);
      const logX = runDuel(versionX, opponent, seed);
      const logY = runDuel(versionY, opponent, seed);
      accumulateVersion(statsX, logX);
      accumulateVersion(statsY, logY);
      accumulateVersion(rowX, logX);
      accumulateVersion(rowY, logY);
      collectChangedOrders(opponent, seed, logX, logY, changedOrders);
    }
    perOpponentRows.push({ opponent, x: rowX, y: rowY });
  });

  const finish = (stats) => ({
    ...stats,
    averageScore: stats.played ? stats.totalScore / stats.played : 0,
  });

  return {
    versionX,
    versionY,
    opponents,
    seedsPerOpponent: perOpponent,
    x: finish(statsX),
    y: finish(statsY),
    perOpponentRows: perOpponentRows.map((row) => ({
      opponent: row.opponent,
      x: finish(row.x),
      y: finish(row.y),
    })),
    changedOrders,
  };
}
