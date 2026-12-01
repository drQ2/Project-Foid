// Smart args — type-based, ORDER-INDEPENDENT argument parsing shared by every command.
//
// Tokens are classified by what they ARE, not where they sit, so these are all equivalent:
//   !gift @bob 5 gold_ring   ==   !gift 5 gold_ring @bob   ==   !gift gold_ring @bob 5
//
//   players: user ids, from <@id> / <@!id> mentions OR raw snowflakes (16–20 digits)
//   nums:    plain integers (optionally signed) that are NOT snowflakes
//   words:   everything else — joined in original order as free text (item name, reason, persona…)

const MENTION = /^<@!?(\d+)>$/;
const SNOWFLAKE = /^\d{16,20}$/;
const INTEGER = /^[+-]?\d+$/;

export function classifyArgs(args) {
  const players = [];
  const nums = [];
  const words = [];
  for (const a of args ?? []) {
    const m = a.match(MENTION);
    if (m) {
      players.push(m[1]);
      continue;
    }
    if (SNOWFLAKE.test(a)) {
      players.push(a);
      continue;
    }
    if (INTEGER.test(a)) {
      nums.push(parseInt(a, 10));
      continue;
    }
    words.push(a);
  }
  return { players, nums, words, text: words.join(' ').trim() };
}

// Resolve a classified player id to a Discord user. Mentions are already cached on the message;
// raw snowflakes fall back to the cache and then a fetch. Returns null if it can't be resolved.
export async function resolveUser(message, playerId) {
  if (!playerId) return null;
  return (
    message.mentions.users.get(playerId) ??
    message.client.users.cache.get(playerId) ??
    (await message.client.users.fetch(playerId).catch(() => null))
  );
}

export default { classifyArgs, resolveUser };
