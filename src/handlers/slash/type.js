// /type <msg> [reply_to] — admin only. Makes the bot say something, optionally as a reply to a
// given message id. The invoker gets a private (ephemeral) confirmation; everyone else just
// sees the bot's message as if it spoke on its own.

import { SlashCommandBuilder, MessageFlags } from 'discord.js';

export const adminOnly = true;

export const data = new SlashCommandBuilder()
  .setName('type')
  .setDescription('Make the bot say something.')
  .addStringOption((o) => o.setName('msg').setDescription('What the bot should say').setRequired(true))
  .addStringOption((o) =>
    o.setName('reply_to').setDescription('Message ID to reply to (optional)').setRequired(false),
  );

export async function execute({ interaction }) {
  const msg = interaction.options.getString('msg', true);
  const replyTo = interaction.options.getString('reply_to');

  if (msg.length > 2000) {
    await interaction.reply({ content: "That's over Discord's 2000-character limit.", flags: MessageFlags.Ephemeral });
    return;
  }

  try {
    const payload = { content: msg };
    // Reply to a specific message when an id is given. failIfNotExists:false → if the id is bad,
    // it sends as a normal message instead of throwing.
    if (replyTo) payload.reply = { messageReference: replyTo, failIfNotExists: false };

    await interaction.channel.send(payload);
    await interaction.reply({ content: 'Sent ✓', flags: MessageFlags.Ephemeral });
  } catch (err) {
    await interaction.reply({ content: `Couldn't send that: ${err.message}`, flags: MessageFlags.Ephemeral });
  }
}

export default { data, adminOnly, execute };
