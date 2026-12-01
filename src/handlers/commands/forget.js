// !forget — admin only. Wipes the ACTIVE persona's conversation memory (and the in-memory
// recent-media buffer). Does NOT touch affection, user notes/artifacts, or saved media —
// only the rolling conversation the bot replays for context.

export const name = 'forget';
export const adminOnly = true;

export async function execute({ message, config, services }) {
  const persona = config.personaName;
  const removed = services.memory.clearCurrentPersona();
  services.mediaContext.clearAll();
  await message.reply({
    content: `🧹 Forgot ${removed} remembered message row(s) for **${persona}**. Clean conversational slate — affection, notes and saved media are untouched.`,
    allowedMentions: { repliedUser: false },
  });
}

export default { name, adminOnly, execute };
