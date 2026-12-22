export function startBotArenaApp() {
  initApp();
}

// BotArena UI: five tabs (Arena, Replay, Leaderboard, Version compare,
// Developer) over the deterministic engine. Playback simply reveals the
// precomputed duel log step by step — the engine itself never uses the
// clock or Math.random, so what you watch is exactly what replays.

import { runDuel, explainBidReason, CAPACITY_PER_LEG } from "./engine.js";
import { MAIN_BOTS, ALL_BOTS, findBotById } from "./bots.js";
import { withLogHash, flattenDuelSteps, explainOrderOutcome, explainDuelVerdict } from "./replay.js";
import { computeLeagueTable, LEAGUE_SEEDS_PER_PAIR } from "./leaderboard.js";
import { runVersionComparison, COMPARISON_SEEDS_PER_OPPONENT } from "./comparison.js";
import {
  BOT_INTERFACE_DOC, EXAMPLE_BOT_CODE, serializeDuelLogForExport,
  downloadDuelLog, parseImportedDuelLog,
} from "./developer.js";

const DEFAULT_SEED = "BOTARENA-7";
const COMPARE_OPPONENT_IDS = ["sprint", "marge", "sparfuchs"];

const state = {
  tab: "arena",
  arena: {
    botAId: "sprint", botBId: "taktik-v2", seed: DEFAULT_SEED,
    log: null, cursor: 0, playing: false, timer: null, speed: 1,
  },
  replay: { log: null, cursor: 0, source: "last arena duel" },
  leaderboard: null,
  compare: { xId: "taktik-v1", yId: "taktik-v2", result: null },
  devStatus: "",
  devStatusError: false,
};

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function botByName(name) {
  return ALL_BOTS.find((bot) => bot.name === name) ||
    { name, icon: "?", color: "#ffb020", strategy: "Imported bot (not in the local roster)." };
}

function botOptions(selectedId, bots) {
  return (bots || ALL_BOTS).map((bot) =>
    `<option value="${bot.id}"${bot.id === selectedId ? " selected" : ""}>${bot.icon} ${bot.name}</option>`,
  ).join("");
}

function newArenaDuel() {
  const a = state.arena;
  a.log = withLogHash(runDuel(findBotById(a.botAId), findBotById(a.botBId), a.seed));
  a.cursor = 0;
  stopPlaying();
  state.replay.log = a.log;
  state.replay.cursor = 0;
  state.replay.source = "last arena duel";
}

// Running totals per bot name after `cursor` revealed steps.
function runningTotals(log, cursor) {
  const totals = { [log.bots.first]: 0, [log.bots.second]: 0 };
  const steps = flattenDuelSteps(log);
  for (let i = 0; i < cursor && i < steps.length; i++) {
    const { row } = steps[i];
    if (row.winnerName) totals[row.winnerName] += row.profit;
  }
  return totals;
}

function bidPaddle(bid, valid, reason) {
  const shown = bid === null || bid === undefined ? "PASS" : bid;
  return `<div class="paddle${valid ? "" : " invalid"}">
    <div class="bid-lbl">sealed bid revealed</div>
    <div class="bid">${shown}</div>
    <div class="reason">${escapeHtml(explainBidReason(reason))}</div>
  </div>`;
}

function botCard(bot, seat, legScore, totalScore, capacity, row, isWinner) {
  const bid = seat === "A" ? row.bidA : row.bidB;
  const valid = seat === "A" ? row.validA : row.validB;
  const reason = seat === "A" ? row.reasonA : row.reasonB;
  const pct = Math.round((100 * capacity) / CAPACITY_PER_LEG);
  return `<div class="bot-card${isWinner ? " winner" : ""}">
    <div class="bot-seat">Seat ${seat}${seat === "A" ? " · wins ties" : ""}</div>
    <div class="bot-name" style="color:${bot.color}">${bot.icon} ${escapeHtml(bot.name)}</div>
    <div class="bot-strategy">${escapeHtml(bot.strategy)}</div>
    <div><span class="big-score">${totalScore}</span> <span class="score-lbl">total · leg ${legScore}</span></div>
    <div class="cap-row">
      <div class="cap-bar"><div class="cap-fill" style="width:${pct}%"></div></div>
      <div class="cap-num">▦ ${capacity}/24</div>
    </div>
    ${bidPaddle(bid, valid, reason)}
  </div>`;
}

function queueStrip(log, cursor) {
  const steps = flattenDuelSteps(log);
  const currentLeg = cursor === 0 ? 1 : steps[Math.min(cursor, 60) - 1].leg;
  const leg = log.legs[currentLeg - 1];
  const revealedInLeg = currentLeg === 1 ? Math.min(cursor, 30) : Math.max(0, cursor - 30);
  const chips = leg.orders.map((row, i) => {
    let cls = "chip";
    if (i < revealedInLeg) {
      cls += row.winner === "A" ? " won-a" : row.winner === "B" ? " won-b" : " skipped";
    }
    if (i === revealedInLeg - 1) cls += " current";
    return `<div class="${cls}">▦${row.size}<small>≤${row.ceiling}</small></div>`;
  }).join("");
  return `<div class="queue">
    <div class="q-lbl">Conveyor — leg ${currentLeg} orders (▦ size · ≤ ceiling) · ${escapeHtml(leg.seatA)} in Seat A vs ${escapeHtml(leg.seatB)} in Seat B</div>
    <div class="chips">${chips}</div>
    <div class="legend"><span style="color:#51cf66">■</span> won by Seat A (${escapeHtml(leg.seatA)}) ·
    <span style="color:#4dabf7">■</span> won by Seat B (${escapeHtml(leg.seatB)}) ·
    dim = no valid bid · outlined = current order</div>
  </div>`;
}

// Shared duel board for Arena and Replay. cursor = revealed steps 0..60.
function duelBoard(log, cursor) {
  const steps = flattenDuelSteps(log);
  const totals = runningTotals(log, cursor);
  if (cursor === 0) {
    const first = log.orders[0];
    const botA = botByName(log.legs[0].seatA);
    const botB = botByName(log.legs[0].seatB);
    const preview = {
      bidA: null, bidB: null, validA: false, validB: false,
      reasonA: "pass", reasonB: "pass", winner: null, profit: 0,
    };
    return `<div class="duel-grid">
      ${botCard(botA, "A", 0, 0, 24, preview, false)}
      <div class="order-card">
        <div class="order-title">Next parcel · order 1/30 · leg 1/2</div>
        <div class="parcels">${"▦".repeat(first.size)}</div>
        <div class="order-nums">
          <div><div class="num">${first.size}</div><div class="lbl">units</div></div>
          <div><div class="num">${first.ceiling}</div><div class="lbl">ceiling</div></div>
          <div><div class="num">${3 * first.size}</div><div class="lbl">cost</div></div>
        </div>
        <div class="order-result">Press ▶ Play or step → to reveal both sealed bids.</div>
      </div>
      ${botCard(botB, "B", 0, 0, 24, preview, false)}
    </div>`;
  }
  const step = steps[cursor - 1];
  const row = step.row;
  const botA = botByName(step.seatA);
  const botB = botByName(step.seatB);
  const result = row.winner === null
    ? "No valid bid — parcel rolls on unclaimed."
    : `${escapeHtml(row.winnerName)} wins · <span class="profit">+${row.profit} profit</span>` +
      (row.validA && row.validB && row.bidA === row.bidB ? " (tie → Seat A)" : "");
  return `<div class="duel-grid">
    ${botCard(botA, "A", row.scoreA, totals[step.seatA], row.capacityA, row, row.winner === "A")}
    <div class="order-card">
      <div class="order-title">Parcel · order ${row.index + 1}/30 · leg ${step.leg}/2</div>
      <div class="parcels">${"▦".repeat(row.size)}</div>
      <div class="order-nums">
        <div><div class="num">${row.size}</div><div class="lbl">units</div></div>
        <div><div class="num">${row.ceiling}</div><div class="lbl">ceiling</div></div>
        <div><div class="num">${3 * row.size}</div><div class="lbl">cost</div></div>
      </div>
      <div class="order-result">${result}</div>
      <div class="legend">Lowest valid bid wins · profit = bid − ${3 * row.size} · winner spends ${row.size} capacity</div>
    </div>
    ${botCard(botB, "B", row.scoreB, totals[step.seatB], row.capacityB, row, row.winner === "B")}
  </div>`;
}

function progressText(log, cursor) {
  if (cursor === 0) return "Leg 1/2 · Order 0/30";
  const step = flattenDuelSteps(log)[cursor - 1];
  return `Leg ${step.leg}/2 · Order ${step.row.index + 1}/30`;
}

function renderArena() {
  const a = state.arena;
  const done = a.cursor >= 60;
  document.getElementById("panel-arena").innerHTML = `
    <div class="controls">
      <label>Bot A (Seat A, leg 1)<select id="arena-bot-a">${botOptions(a.botAId)}</select></label>
      <label>Bot B<select id="arena-bot-b">${botOptions(a.botBId)}</select></label>
      <label>Seed<input type="text" id="arena-seed" value="${escapeHtml(a.seed)}" size="16"></label>
      <button class="ghost" data-action="random-seed" title="Pick a fresh seed (only chooses the seed; the engine stays deterministic)">🎲 New seed</button>
      <button class="action" data-action="new-duel">Start duel</button>
      <button class="ghost" data-action="arena-back" ${a.cursor === 0 ? "disabled" : ""}>⏮ Step</button>
      <button class="action" data-action="arena-play">${a.playing ? "⏸ Pause" : "▶ Play"}</button>
      <button class="ghost" data-action="arena-fwd" ${done ? "disabled" : ""}>Step ⏭</button>
      <label>Speed<select id="arena-speed">
        ${[0.5, 1, 2, 4].map((s) => `<option value="${s}"${s === a.speed ? " selected" : ""}>${s}×</option>`).join("")}
      </select></label>
      <div class="progress">${progressText(a.log, a.cursor)}</div>
    </div>
    <div class="banner">
      <div><span class="lbl">SEED</span> <span class="val">${escapeHtml(a.log.seed)}</span></div>
      <div><span class="lbl">LOG HASH</span> <span class="val">${a.log.hash}</span></div>
      <div class="verdict">${done ? escapeHtml(explainDuelVerdict(a.log)) : "Same 30 orders twice — seats swap, capacity resets to 24."}</div>
    </div>
    ${duelBoard(a.log, a.cursor)}
    ${queueStrip(a.log, a.cursor)}`;
}

function renderReplay() {
  const r = state.replay;
  const log = r.log;
  const steps = flattenDuelSteps(log);
  const why = r.cursor === 0
    ? "Step forward to see why each order was won or lost."
    : explainOrderOutcome(steps[r.cursor - 1]);
  document.getElementById("panel-replay").innerHTML = `
    <div class="controls">
      <label>Replay seed<input type="text" id="replay-seed" value="${escapeHtml(log.seed)}" size="16"></label>
      <label>Bot A<select id="replay-bot-a">${botOptions(findBotIdByName(log.bots.first))}</select></label>
      <label>Bot B<select id="replay-bot-b">${botOptions(findBotIdByName(log.bots.second))}</select></label>
      <button class="action" data-action="load-replay">Load replay</button>
      <button class="ghost" data-action="replay-last">↩ Last arena duel</button>
      <button class="ghost" data-action="replay-back" ${r.cursor === 0 ? "disabled" : ""}>⏮ Step</button>
      <button class="ghost" data-action="replay-fwd" ${r.cursor >= 60 ? "disabled" : ""}>Step ⏭</button>
      <div class="progress">${progressText(log, r.cursor)}</div>
    </div>
    <div class="huge-banner">
      <div><div class="lbl">SEED</div><div class="val">${escapeHtml(log.seed)}</div></div>
      <div><div class="lbl">LOG HASH</div><div class="val">${log.hash || ""}</div></div>
      <div><div class="lbl">SOURCE</div><div style="font-size:19px;font-weight:800;padding-top:14px">${escapeHtml(r.source)}</div></div>
    </div>
    ${duelBoard(log, r.cursor)}
    <div class="why"><span class="why-lbl">Why this order? </span>${escapeHtml(why)}
      ${r.cursor >= 60 ? `<br><b>${escapeHtml(explainDuelVerdict(log))}</b>` : ""}</div>`;
}

function findBotIdByName(name) {
  const bot = ALL_BOTS.find((b) => b.name === name);
  return bot ? bot.id : MAIN_BOTS[0].id;
}

function renderLeaderboard() {
  if (!state.leaderboard) {
    state.leaderboard = computeLeagueTable(MAIN_BOTS, LEAGUE_SEEDS_PER_PAIR);
  }
  const league = state.leaderboard;
  const rows = league.rows.map((row, i) => `<tr>
    <td class="name" style="color:${row.bot.color}">${i + 1}. ${row.bot.icon} ${row.bot.name}
      <div style="font-size:12.5px;color:#cfc4ae;font-weight:400">${escapeHtml(row.bot.strategy)}</div></td>
    <td>${row.played}</td><td>${row.wins}</td><td>${row.draws}</td><td>${row.losses}</td>
    <td style="font-size:23px;font-weight:900">${row.points}</td>
    <td>${row.averageScore.toFixed(1)}</td>
    <td>${row.profitPerWonOrder.toFixed(2)}</td>
    <td>${row.capacityUsePercent}%</td>
  </tr>`).join("");
  const header = MAIN_BOTS.map((b) => `<th style="color:${b.color}">${b.icon} ${b.name.split(" ")[0]}</th>`).join("");
  const matrixRows = MAIN_BOTS.map((botA) => {
    const cells = MAIN_BOTS.map((botB) => {
      if (botA.id === botB.id) return "<td>—</td>";
      const cell = league.matrix[botA.id + "|" + botB.id];
      return `<td>${cell.winsA}-${cell.draws}-${cell.winsB}</td>`;
    }).join("");
    return `<tr><td class="name" style="color:${botA.color}">${botA.icon} ${botA.name}</td>${cells}</tr>`;
  }).join("");
  document.getElementById("panel-leaderboard").innerHTML = `
    <p class="note">Round-robin of the <b>6 main bots</b> (Taktik once, as <b>v2</b>; v1 is in the version comparison).
    Every pair duels on <b>${league.seedsPerPair} seeds</b> (${league.duelsPlayed} duels); each duel plays <b>both seat orders</b>
    (leg 2 swaps Seat A/B, capacity resets). Points: <b>3 win · 1 draw</b>, sorted by points then average score.</p>
    <table>
      <tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th><th>Points</th>
      <th>Avg score</th><th>Avg profit / won order</th><th>Capacity used</th></tr>
      ${rows}
    </table>
    <h2>Head-to-head (W-D-L from the row bot's view, ${league.seedsPerPair} duels per pair)</h2>
    <table class="matrix"><tr><th></th>${header}</tr>${matrixRows}</table>`;
}

function deltaCell(before, after, digits) {
  const d = after - before;
  const cls = d > 0 ? "delta-pos" : d < 0 ? "delta-neg" : "";
  const sign = d > 0 ? "+" : "";
  return `<span class="${cls}">${sign}${d.toFixed(digits)}</span>`;
}

function bidShown(bid) {
  return bid === null || bid === undefined ? "pass" : bid;
}

function renderCompare() {
  const c = state.compare;
  if (!c.result) {
    c.result = runVersionComparison(
      findBotById(c.xId), findBotById(c.yId),
      COMPARE_OPPONENT_IDS.map(findBotById), COMPARISON_SEEDS_PER_OPPONENT,
    );
  }
  const r = c.result;
  const perOpponent = r.perOpponentRows.map((row) => `<tr>
    <td class="name" style="color:${row.opponent.color}">${row.opponent.icon} ${row.opponent.name}</td>
    <td>${row.x.wins}-${row.x.draws}-${row.x.losses}</td>
    <td>${row.y.wins}-${row.y.draws}-${row.y.losses}</td>
    <td>${row.x.averageScore.toFixed(1)}</td>
    <td>${row.y.averageScore.toFixed(1)}</td>
    <td>${deltaCell(row.x.averageScore, row.y.averageScore, 1)}</td>
  </tr>`).join("");
  const changedShown = r.changedOrders.slice(0, 60).map((ch) => `<tr>
    <td>${escapeHtml(ch.opponent)}</td><td style="font-family:Consolas,monospace">${escapeHtml(ch.seed)}</td>
    <td>${ch.leg}</td><td>${ch.order}</td><td>▦${ch.size} ≤${ch.ceiling}</td>
    <td>${ch.winnerBefore} (${bidShown(ch.bidBefore)})</td>
    <td>→</td>
    <td>${ch.winnerAfter} (${bidShown(ch.bidAfter)})</td>
  </tr>`).join("");
  document.getElementById("panel-compare").innerHTML = `
    <div class="controls">
      <label>Version X<select id="compare-x">${botOptions(c.xId)}</select></label>
      <label>Version Y<select id="compare-y">${botOptions(c.yId)}</select></label>
      <button class="action" data-action="run-compare">Run comparison</button>
      <div class="progress">Same 3 opponents · ${r.seedsPerOpponent} seeds each · identical seeds for X and Y</div>
    </div>
    <p class="note"><b>${escapeHtml(r.versionX.name)}</b> vs <b>${escapeHtml(r.versionY.name)}</b> against
    Sprint, Marge and Sparfuchs. Deterministic engine: every difference below is caused by the version change alone.
    "version / opponent / none" = who won the order.</p>
    <table>
      <tr><th>Version</th><th>Played</th><th>W-D-L</th><th>Avg score</th><th>Total profit</th><th>Δ vs other</th></tr>
      <tr><td class="name" style="color:${r.versionX.color}">${r.versionX.icon} ${r.versionX.name} (X)</td>
        <td>${r.x.played}</td><td>${r.x.wins}-${r.x.draws}-${r.x.losses}</td>
        <td>${r.x.averageScore.toFixed(1)}</td><td>${r.x.totalProfit}</td><td>—</td></tr>
      <tr><td class="name" style="color:${r.versionY.color}">${r.versionY.icon} ${r.versionY.name} (Y)</td>
        <td>${r.y.played}</td><td>${r.y.wins}-${r.y.draws}-${r.y.losses}</td>
        <td>${r.y.averageScore.toFixed(1)}</td><td>${r.y.totalProfit}</td>
        <td>${deltaCell(r.x.averageScore, r.y.averageScore, 1)} avg · ${deltaCell(r.x.totalProfit, r.y.totalProfit, 0)} profit</td></tr>
    </table>
    <div class="two-col" style="margin-top:12px">
      <div>
        <h2 style="margin-top:0">Per opponent (W-D-L, avg score)</h2>
        <table><tr><th>Opponent</th><th>X</th><th>Y</th><th>X avg</th><th>Y avg</th><th>Δ</th></tr>${perOpponent}</table>
      </div>
      <div>
        <h2 style="margin-top:0">Orders changed: ${r.changedOrders.length} <span style="font-size:14px;color:#cfc4ae">(winner or version bid; showing first ${Math.min(60, r.changedOrders.length)}, scroll)</span></h2>
        <div class="scroll-box"><table>
          <tr><th>Vs</th><th>Seed</th><th>Leg</th><th>#</th><th>Order</th><th>Before</th><th></th><th>After</th></tr>
          ${changedShown}
        </table></div>
      </div>
    </div>
    <div class="dev-strip">
      <div><b>Developer:</b> bot = <code>{ name, decide(state) → integer bid | null }</code> · state has own capacity only, never the opponent's</div>
      <div><b>Export / import:</b> full duel log JSON (seed, orders, bids, validity, hash) on the Developer tab — import loads straight into Replay</div>
      <div><b>Add a bot:</b> one object in <code>game/src/bots.js</code> joins arena, leaderboard and comparisons</div>
    </div>`;
}

function renderDeveloper() {
  document.getElementById("panel-developer").innerHTML = `
    <div class="two-col">
      <div>
        <h2 style="margin-top:0">Bot interface</h2>
        <pre class="code">${escapeHtml(BOT_INTERFACE_DOC)}</pre>
      </div>
      <div>
        <h2 style="margin-top:0">Example bot + how to add yours</h2>
        <pre class="code">${escapeHtml(EXAMPLE_BOT_CODE)}</pre>
        <p class="note">Bots must be deterministic (no Math.random, no clock) so duels replay exactly.
        Zufall-fix shows how to be pseudo-random yet replayable: hash the seed + order index.</p>
      </div>
    </div>
    <h2>Export duel log (JSON)</h2>
    <p class="note">Exports the current arena duel: seed <b>${escapeHtml(state.arena.log.seed)}</b>,
    hash <b>${state.arena.log.hash}</b> — seed, bot names, all 30 orders, per-leg per-order bids,
    validity + reasons, winners, profit, capacity after, running scores, totals, winner.</p>
    <button class="action" data-action="export-download">⬇ Download JSON</button>
    <button class="ghost" data-action="export-copy">⧉ Copy JSON</button>
    <h2>Import duel log → Replay</h2>
    <p class="note">Paste an exported log or choose the file. It is validated (shape, ranges, and the
    hash must match) and then loaded into the Replay tab.</p>
    <textarea id="import-text" placeholder="Paste duel log JSON here…"></textarea>
    <div style="margin-top:8px; display:flex; gap:10px; align-items:center">
      <button class="action" data-action="import-paste">Validate + load into Replay</button>
      <input type="file" id="import-file" accept="application/json,.json">
    </div>
    <div class="status${state.devStatusError ? " error" : ""}" id="dev-status">${escapeHtml(state.devStatus)}</div>`;
}

function renderAll() {
  renderArena();
  renderReplay();
  renderLeaderboard();
  renderCompare();
  renderDeveloper();
}

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll("#tabs button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  document.querySelectorAll(".panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === "panel-" + tab);
  });
}

function stopPlaying() {
  state.arena.playing = false;
  if (state.arena.timer) {
    clearInterval(state.arena.timer);
    state.arena.timer = null;
  }
}

function togglePlaying() {
  const a = state.arena;
  if (a.playing) {
    stopPlaying();
    renderArena();
    return;
  }
  if (a.cursor >= 60) a.cursor = 0;
  a.playing = true;
  a.timer = setInterval(() => {
    a.cursor += 1;
    if (a.cursor >= 60) {
      a.cursor = 60;
      stopPlaying();
    }
    renderArena();
  }, 900 / a.speed);
  renderArena();
}

function setDevStatus(message, isError) {
  state.devStatus = message;
  state.devStatusError = Boolean(isError);
  renderDeveloper();
}

function importLogText(text, sourceLabel) {
  const result = parseImportedDuelLog(text);
  if (!result.ok) {
    setDevStatus("Import rejected: " + result.error, true);
    return;
  }
  state.replay.log = withLogHash(result.log);
  state.replay.cursor = 0;
  state.replay.source = sourceLabel;
  setDevStatus("Imported duel " + result.log.seed + " (hash " + state.replay.log.hash + ") — loaded into Replay.", false);
  renderReplay();
  switchTab("replay");
}

function handleAction(action) {
  const a = state.arena;
  const r = state.replay;
  switch (action) {
    case "new-duel":
      a.botAId = document.getElementById("arena-bot-a").value;
      a.botBId = document.getElementById("arena-bot-b").value;
      a.seed = document.getElementById("arena-seed").value.trim() || DEFAULT_SEED;
      newArenaDuel();
      renderAll();
      break;
    case "random-seed":
      // Only picks a fresh seed label; the engine itself is deterministic.
      a.seed = "seed-" + Date.now().toString(36);
      document.getElementById("arena-seed").value = a.seed;
      break;
    case "arena-play":
      togglePlaying();
      break;
    case "arena-fwd":
      stopPlaying();
      a.cursor = Math.min(60, a.cursor + 1);
      renderArena();
      break;
    case "arena-back":
      stopPlaying();
      a.cursor = Math.max(0, a.cursor - 1);
      renderArena();
      break;
    case "load-replay": {
      const seed = document.getElementById("replay-seed").value.trim() || DEFAULT_SEED;
      const botA = findBotById(document.getElementById("replay-bot-a").value);
      const botB = findBotById(document.getElementById("replay-bot-b").value);
      r.log = withLogHash(runDuel(botA, botB, seed));
      r.cursor = 0;
      r.source = "rebuilt from seed";
      renderReplay();
      break;
    }
    case "replay-last":
      r.log = a.log;
      r.cursor = 0;
      r.source = "last arena duel";
      renderReplay();
      break;
    case "replay-fwd":
      r.cursor = Math.min(60, r.cursor + 1);
      renderReplay();
      break;
    case "replay-back":
      r.cursor = Math.max(0, r.cursor - 1);
      renderReplay();
      break;
    case "run-compare":
      state.compare.xId = document.getElementById("compare-x").value;
      state.compare.yId = document.getElementById("compare-y").value;
      state.compare.result = null;
      renderCompare();
      break;
    case "export-download": {
      const filename = downloadDuelLog(a.log);
      setDevStatus("Downloaded " + filename + " (" + serializeDuelLogForExport(a.log).length + " bytes).", false);
      break;
    }
    case "export-copy": {
      const text = serializeDuelLogForExport(a.log);
      const done = () => setDevStatus("Copied duel log JSON (" + text.length + " bytes) to the clipboard.", false);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => {
          setDevStatus("Clipboard blocked by the browser — use Download JSON instead.", true);
        });
      } else {
        setDevStatus("Clipboard unavailable — use Download JSON instead.", true);
      }
      break;
    }
    case "import-paste":
      importLogText(document.getElementById("import-text").value, "imported JSON");
      break;
  }
}

function initApp() {
  newArenaDuel();

  // Deterministic screenshot mode: ?shot=arena|replay|leaderboard|compare
  const params = new URLSearchParams(location.search);
  const shot = params.get("shot");
  if (shot === "arena") {
    state.arena.cursor = 15; // mid leg 1, bids revealed
  } else if (shot === "replay") {
    const steps = flattenDuelSteps(state.replay.log);
    let cursor = 50;
    for (let i = 30; i < 60; i++) {
      const row = steps[i].row;
      const interesting = (!row.validA && row.reasonA !== "pass") ||
        (!row.validB && row.reasonB !== "pass") ||
        (row.validA && row.validB && row.bidA === row.bidB);
      if (interesting) { cursor = i + 1; break; }
    }
    if (cursor === 50) {
      // No tie/invalid in leg 2: stop on a rich late win instead.
      for (let i = 42; i < 60; i++) {
        if (steps[i].row.winner && steps[i].row.profit >= 8) { cursor = i + 1; break; }
      }
    }
    state.replay.cursor = cursor;
    state.replay.source = "rebuilt from seed";
  }

  renderAll();
  if (shot && ["arena", "replay", "leaderboard", "compare"].includes(shot)) {
    switchTab(shot);
  }

  document.getElementById("tabs").addEventListener("click", (event) => {
    const tab = event.target.dataset && event.target.dataset.tab;
    if (tab) switchTab(tab);
  });
  document.addEventListener("click", (event) => {
    const action = event.target.dataset && event.target.dataset.action;
    if (action) handleAction(action);
  });
  document.addEventListener("change", (event) => {
    if (event.target.id === "arena-speed") {
      state.arena.speed = Number(event.target.value);
      if (state.arena.playing) { stopPlaying(); togglePlaying(); }
    }
    if (event.target.id === "import-file" && event.target.files.length > 0) {
      const file = event.target.files[0];
      file.text().then((text) => importLogText(text, "imported file " + file.name));
    }
  });
  document.addEventListener("keydown", (event) => {
    const tag = event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.code === "Space") {
      event.preventDefault();
      if (state.tab === "arena") togglePlaying();
    } else if (event.key === "ArrowRight") {
      if (state.tab === "arena") handleAction("arena-fwd");
      if (state.tab === "replay") handleAction("replay-fwd");
    } else if (event.key === "ArrowLeft") {
      if (state.tab === "arena") handleAction("arena-back");
      if (state.tab === "replay") handleAction("replay-back");
    }
  });

  // Small handle for automated playtests; not used by the UI itself.
  window.__botarena = { state, switchTab, handleAction };
}

startBotArenaApp();
