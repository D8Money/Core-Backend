import crypto from "node:crypto";

// 🟡 Core's own: bot accounts, for the player bots' places on tournament and Arena leaderboards (settings bots.onLeaderboards,
// services/fortnite/battleroyale.js recordresults). Epic's leaderboards held only players; on Core a bot that plays a
// tournament or Arena match is scored like one, under an account of its own that nobody can sign in to.
//
// A bot account is {id, displayName, email, created, bot: true}, with no password. The account store keeps it out of its
// names (no sign-in, no friend search, no name taken from a player) and out of list(): only get(id) finds it, as a
// leaderboard's names are read.
//
// Its id is the one the gameserver reports (botId; it sends no accountId, so a backend from before skips the result): from 12.21 a Phoebe bot's UniqueId is its name row's account id
// (BotsUniqueIDUseValidAccountID, CoreV2 #1129), the same every match. Without one (older builds' bots), the id is made
// from the bot's name, so a name is always the same account.

export const maxBotNameLength = 64;
const accountIdPattern = /^[0-9a-f]{32}$/i;

export const isBotResult = (result) => result?.isBot === true;

// The bot's name as the report gives it, or null for none usable.
export function botNameOf(result) {
  const name = typeof result?.displayName === "string" ? result.displayName.trim() : "";
  return name.length > 0 && name.length <= maxBotNameLength && !/[\u0000-\u001f]/.test(name) ? name : null;
}

// The id a bot's account has: the reported botId when it is an account id, else one made from its name.
export function botAccountIdOf(result, name = botNameOf(result)) {
  if (typeof result?.botId === "string" && accountIdPattern.test(result.botId)) return result.botId.toLowerCase();
  return name ? crypto.createHash("md5").update(`core-bot:${name.toLowerCase()}`).digest("hex") : null;
}

// The bot's account, made the first time the bot is reported. null for a result with no usable name, or whose id is a
// player's account.
export function botAccountOf(accounts, result) {
  const name = botNameOf(result);
  const id = botAccountIdOf(result, name);
  return id && name ? accounts.getOrCreateBot(id, name) : null;
}
