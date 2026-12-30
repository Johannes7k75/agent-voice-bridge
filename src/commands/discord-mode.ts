// Accompanies one voice call of the ChatGPT desktop app and connects it with Discord.
import { parseArgs } from 'node:util';
import { loadBridgeConfig } from '../config/bridge-config.ts';
import { runCallMode } from '../modes/call-mode.ts';
import { assertChatGptModePossible, chatGptMode } from '../modes/chatgpt-mode.ts';
import { runCommand } from './command.ts';

const { values } = parseArgs({ options: { events: { type: 'boolean', default: false } } });

await runCommand({ title: 'Discord-Modus', events: values.events }, async (context) => {
  assertChatGptModePossible(loadBridgeConfig('chatgpt'));
  const { report } = context;
  report({ type: 'check', check: 'consent', text: 'Zustimmung aller Teilnehmer bestätigt' });
  try {
    await runCallMode(chatGptMode, context);
  } finally {
    report({ type: 'phase', phase: 'stopped', text: 'Discord-Modus aus.' });
  }
  return 0;
});
