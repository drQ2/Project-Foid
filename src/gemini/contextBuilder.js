// Assembles what the model sees: the system instruction string and the `contents` array.

// Order matters: 
// mechanics first, the persona/character, who ur talking to rn (with their current affection so the character self-modulates), finally live server context.
export function buildSystemInstruction({
  systemInstructionsText,
  personaText,
  affection,
  affectionMax,
  tierName,
  userNotesBlock,
  emojiContext,
  firstImpressionNote,
  targetUser,
  // Optional flavor.
  moodPrompt = null,
  married = false,
  interactionRank = null,
  moderationNote = null,
}) {
  const sections = [];

  sections.push(systemInstructionsText.trim());

  sections.push(
    `# Your character\n` +
      `This is who you are — your personality, appearance, interests, voice, and your own guidance ` +
      `for how to treat people at each affection level. Stay in this character at all times.\n\n` +
      `${personaText.trim()}`,
  );

  // Current global mood (forced or self-chosen).
  if (moodPrompt) {
    sections.push(`# Your current mood\n${moodPrompt}`);
  }

  // Who you're talking to — or, if married, the special bond block (still adoring voice).
  if (married) {
    sections.push(
      `# [MARRIED]\n` +
        `You are MARRIED to ${targetUser.label} (user id: ${targetUser.id}). Your bond is unbreakable ` +
        `and your affection for them is maxed out forever (∞). Treat them with your deepest, most ` +
        `adoring affection — top tier, always. There is no judging or scoring them anymore; you simply love them.`,
    );
  } else {
    sections.push(
      `# Who you're talking to right now\n` +
        `You are talking to ${targetUser.label} (user id: ${targetUser.id}). Your current affection ` +
        `toward them is ${affection}/${affectionMax} (tier: ${tierName}). Treat them the way your ` +
        `character treats someone at this affection level.`,
    );
  }

  // Standing on the server — only injected for top-ranked users.
  if (interactionRank != null) {
    sections.push(
      `[SERVER STANDING — weave in naturally only if it fits the moment]\n` +
        `- This user is **#${interactionRank} most active** (top interactions) on the server — one of the people you talk to most.`,
    );
  }

  if (userNotesBlock) {
    sections.push(userNotesBlock);
  }

  if (firstImpressionNote) {
    sections.push(`# First impression\n${firstImpressionNote}`);
  }

  // Agentic moderation powers — only present for an authorized admin while the module is enabled.
  if (moderationNote) {
    sections.push(`# Moderation (admin tools active)\n${moderationNote}`);
  }

  if (emojiContext) {
    sections.push(emojiContext);
  }

  return sections.join('\n\n---\n\n');
}

// Turn stored memory rows into Gemini content turns, then append the current message.
// memoryRows: [{ role: 'user'|'model', content, user_id }]
// currentParts: array of Gemini Part objects (text + inlineData) for this message.
export function buildContents({ memoryRows, currentParts }) {
  const contents = [];

  for (const row of memoryRows) {
    contents.push({
      role: row.role === 'model' ? 'model' : 'user',
      parts: [{ text: row.content }],
    });
  }

  contents.push({ role: 'user', parts: currentParts });
  return contents;
}

export default { buildSystemInstruction, buildContents };
