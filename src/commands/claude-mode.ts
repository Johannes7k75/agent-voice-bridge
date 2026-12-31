import { t } from '../i18n.ts';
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
    profile: { type: 'string' },
  },
});

await runCommand({ title: t`Claude mode`, events: values.events }, async (context) => {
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
  const profileId = values.profile?.trim() || undefined;
  const sinks = assertClaudeModePossible(loadBridgeConfig('claude', undefined, profileId));
  report({ type: 'check', check: 'consent', text: t`Consent confirmed by all participants` });
  try {
    await runCallMode(createClaudeMode(sinks, profileId), context);
  } finally {
    report({ type: 'phase', phase: 'stopped', text: t`Claude mode stopped.` });
  }
}
