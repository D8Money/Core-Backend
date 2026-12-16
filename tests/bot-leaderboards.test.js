import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { botAccountIdOf, botAccountOf, botNameOf, isBotResult } from "../src/accounts/bots.js";
import { createAccountStore } from "../src/accounts/store.js";
import { dedicatedServerToken, send, startBackend, userLogin } from "./helpers.js";

// The player bots on tournament and Arena leaderboards (accounts/bots.js, settings bots.onLeaderboards): a Core V2
// gameserver reports its bots' results (isBot), and while the switch is on each bot is scored under a bot account.

const withDataDir = (run) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "core-botboards-"));
  try {
    return run(dataDir);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
};

test("a bot's account id: its reported account id, else one made from its name, the same every time", () => {
  assert.equal(isBotResult({ isBot: true }), true);
  assert.equal(isBotResult({ isBot: "true" }), false);
  assert.equal(botNameOf({ displayName: "  Lunar Llama " }), "Lunar Llama");
  assert.equal(botNameOf({ displayName: "" }), null);
  assert.equal(botNameOf({ displayName: "x".repeat(65) }), null);
  assert.equal(botNameOf({ displayName: "bad\nname" }), null);
  const reported = "0123456789ABCDEF0123456789ABCDEF";
  assert.equal(botAccountIdOf({ botId: reported, displayName: "A" }), reported.toLowerCase());
  const made = botAccountIdOf({ displayName: "Lunar Llama" });
  assert.match(made, /^[0-9a-f]{32}$/);
  assert.equal(botAccountIdOf({ displayName: "lunar llama" }), made, "names are compared without case");
  assert.notEqual(botAccountIdOf({ displayName: "Other" }), made);
  assert.equal(botAccountIdOf({ botId: "not-hex" }), null);
});

test("bot accounts: found by id only, never by name or in the list, never a player's id, kept through a restart", () => withDataDir((dataDir) => {
  const accounts = createAccountStore(dataDir);
  const player = accounts.getOrCreate("Lunar Llama");
  const bot = botAccountOf(accounts, { isBot: true, displayName: "Lunar Llama" });
  assert.ok(bot && bot.bot === true && bot.id !== player.id && !bot.password);
  assert.equal(accounts.get(bot.id), bot);
  assert.equal(accounts.findByName("Lunar Llama"), player, "the player keeps the name");
  assert.equal(accounts.findByLogin("Lunar Llama"), player);
  assert.ok(!accounts.list().includes(bot));
  assert.deepEqual(accounts.bots(), [bot]);
  assert.equal(accounts.getOrCreateBot(player.id, "Imposter"), null, "a player's id never becomes a bot's");
  assert.equal(accounts.get(player.id).bot, undefined);
  const renamed = accounts.getOrCreateBot(bot.id, "Renamed");
  assert.equal(renamed.displayName, "Renamed");
  const again = createAccountStore(dataDir);
  assert.equal(again.get(bot.id).displayName, "Renamed");
  assert.equal(again.findByName("Renamed"), undefined);
  assert.equal(again.list().length, 1);
}));

const v830 = "5793395";
const agent830 = `Fortnite/++Fortnite+Release-8.30-CL-${v830} Windows/10.0.26200.1.256.64bit`;
const ask = (port, method, urlPath, token, body) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return send({ host: "127.0.0.1", port, method, path: urlPath, headers: { "User-Agent": agent830, ...(token ? { Authorization: `bearer ${token}` } : {}),
    ...(text ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) } : {}) } }, text);
};
const startWithBots = async (onLeaderboards) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "core-botboards-"));
  fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ bots: { onLeaderboards } }));
  return startBackend({ dataDir });
};
const arenaMatch = (player, botName) => ({ playlistId: 58074, matchId: "0123456789abcdef0123456789abcdee",
  results: [{ accountId: player.accountId, place: 2, kills: 1, secondsAlive: 1500 },
    { isBot: true, displayName: botName, place: 1, kills: 20, secondsAlive: 1600 }] });

test("8.30's Arena: with the switch on, a bot's result earns its bot account Hype, as a player's does", async () => {
  const backend = await startWithBots(true);
  try {
    const ann = await userLogin(backend.port, "BotBoardAnn");
    const serverToken = await dedicatedServerToken(backend.port);
    const recorded = await ask(backend.port, "POST", "/fortnite/api/game/v2/battleroyale/recordresults", serverToken, arenaMatch(ann, "Lunar Llama"));
    assert.equal(recorded.status, 200, JSON.stringify(recorded.body));
    assert.ok(!recorded.body.results.some((result) => result.accountId !== ann.accountId), "the end-of-match answers are the players' only");
    const botId = botAccountIdOf({ displayName: "Lunar Llama" });
    const bot = await ask(backend.port, "GET", `/api/v1/players/Fortnite/${botId}`, serverToken);
    // Solo, place 1, 20 eliminations: 3 + 2 + 2 + 3 placement, 20 for the eliminations (tests/arena.test.js).
    assert.equal(bot.body.persistentScores?.Hype, 3 + 2 + 2 + 3 + 20, JSON.stringify(bot.body));
    const player = await ask(backend.port, "GET", `/api/v1/players/Fortnite/${ann.accountId}`, ann.token);
    assert.equal(player.body.persistentScores.Hype, 3 + 2 + 2 + 1, "the player's Hype is their own");
    // The bot's name, as a leaderboard's are looked up.
    const named = await ask(backend.port, "GET", `/account/api/public/account?accountId=${botId}`, ann.token);
    assert.equal(named.body?.[0]?.displayName, "Lunar Llama", JSON.stringify(named.body));
    // Not a player anyone can find.
    const search = await ask(backend.port, "GET", "/api/v1/search?prefix=lunar", ann.token);
    assert.deepEqual(search.body, []);
  } finally {
    backend.close();
  }
});

test("with the switch off (the default), or from a player's token, bots' results count for nothing and make no account", async () => {
  const off = await startWithBots(false);
  try {
    const ann = await userLogin(off.port, "BotBoardOff");
    const serverToken = await dedicatedServerToken(off.port);
    const recorded = await ask(off.port, "POST", "/fortnite/api/game/v2/battleroyale/recordresults", serverToken, arenaMatch(ann, "Off Bot"));
    assert.equal(recorded.status, 200);
    const botId = botAccountIdOf({ displayName: "Off Bot" });
    assert.ok(!fs.existsSync(path.join(off.dataDir, "accounts", botId)));
  } finally {
    off.close();
  }
  const on = await startWithBots(true);
  try {
    const ann = await userLogin(on.port, "BotBoardCheat");
    const recorded = await ask(on.port, "POST", "/fortnite/api/game/v2/battleroyale/recordresults", ann.token, arenaMatch(ann, "Cheat Bot"));
    assert.ok(recorded.status < 500);
    const botId = botAccountIdOf({ displayName: "Cheat Bot" });
    assert.ok(!fs.existsSync(path.join(on.dataDir, "accounts", botId)), "only a dedicated server reports bots");
  } finally {
    on.close();
  }
});

test("Chapter 2's events download gives each window its scoreLocations (12.41 reads them; 10.40's download is unchanged)", async () => {
  const { eventsDownload, hasScoreLocations } = await import("../src/tournaments/eventsservice.js");
  assert.deepEqual(["9380822", "9562734", "12905909"].map(hasScoreLocations), [false, true, true]);
  for (const window of eventsDownload("acc", "9380822").events.flatMap((event) => event.eventWindows)) assert.equal(window.scoreLocations, undefined);
  const windows = eventsDownload("acc", "12905909").events.flatMap((event) => event.eventWindows);
  assert.ok(windows.length > 0);
  for (const window of windows) {
    assert.deepEqual(window.scoreLocations, [{ scoreMode: "window", scoreId: window.eventWindowId, leaderboardId: window.leaderboardId,
      useIndividualScores: false }]);
  }
});

test("Chapter 2's scores carry teamId (the team's ids joined by \":\") and score; 10.40's don't", async () => {
  const { eventsDownload } = await import("../src/tournaments/eventsservice.js");
  const scored = (build) => eventsDownload("acc", build).scores;
  for (const score of scored("9380822")) assert.equal(score.score, undefined);
  for (const score of scored("12905909")) {
    assert.equal(score.teamId, [...score.teamAccountIds].sort().join(":"));
    assert.equal(score.score, score.pointsEarned);
  }
});
