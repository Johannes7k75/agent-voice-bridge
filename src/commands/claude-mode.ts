// Accompanies one voice call of Claude Desktop and connects it with Discord.
// With --probe it only shows which audio streams Claude Desktop has.
import { parseArgs } from 'node:util';
import { loadBridgeConfig } from '../config/bridge-config.ts';
import { runCallMode } from '../modes/call-mode.ts';
import {
  assertClaudeModePossible,
  assertLinux,
  createClaudeMode,
  describeClaudeAudio,
} from '../modes/claude-mode.ts';
import { readAudioGraph } from '../pipewire/audio-graph.ts';
import { type CommandContext, runCommand } from './command.ts';

const { values } = parseArgs({
  options: {
    probe: { type: 'boolean', default: false },
    events: { type: 'boolean', default: false },
  },
});

await runCommand({ title: 'Claude-Modus', events: values.events }, async (context) => {
  assertLinux();
  await (values.probe ? probe(context) : accompanyCall(context));
  return 0;
});

async function probe({ report }: CommandContext): Promise<void> {
  for (const text of describeClaudeAudio(await readAudioGraph())) {
    report({ type: 'message', level: 'info', text });
  }
}

async function accompanyCall(context: CommandContext): Promise<void> {
  const { report } = context;
  assertClaudeModePossible(loadBridgeConfig('claude'));
  report({ type: 'check', check: 'consent', text: 'Zustimmung aller Teilnehmer bestätigt' });
  try {
    await runCallMode(createClaudeMode(), context);
  } finally {
    report({ type: 'phase', phase: 'stopped', text: 'Claude-Modus aus.' });
  }
}
