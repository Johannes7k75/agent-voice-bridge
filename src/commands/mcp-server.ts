// Offers direct messages and the voice call as MCP tools, together with a skill that explains
// them. Speaks MCP over standard input and output and ends with the program that started it.
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { migrateConfigFile } from '../config/config-migration.ts';
import { loadDirectMessageConfig } from '../direct-messages/config.ts';
import { listenForMessages } from '../direct-messages/listener.ts';
import { openDirectMessages } from '../direct-messages/open.ts';
import { LongRunning } from '../mcp/long-running.ts';
import { createBridgeServer } from '../mcp/server.ts';
import { VoiceCall } from '../mcp/voice-call.ts';
import { projectFile } from '../shared/project-files.ts';

const CLEANUP_TIMEOUT_MS = 15_000;

migrateConfigFile();
const call = new VoiceCall();
const longRunning = new LongRunning();
const skills = await loadSkills(projectFile('skills'), { strict: true });

serveStdio(() =>
  createBridgeServer({
    call,
    longRunning,
    skills,
    // Read anew each time, so that changed settings count without a restart.
    openMessages: () => openDirectMessages(loadDirectMessageConfig()),
    startListener: (handlers) => listenForMessages(loadDirectMessageConfig().token, handlers),
  }),
);

process.stdout.on('error', () => {});
for (const event of ['end', 'close', 'error']) {
  process.stdin.once(event, () => void shutDown());
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => void shutDown());
}

/** The bot leaves the voice channel. The bridge would also do so if this server crashed. */
async function shutDown(): Promise<void> {
  setTimeout(() => process.exit(1), CLEANUP_TIMEOUT_MS).unref();
  longRunning.close();
  await call.stop();
  process.exit(0);
}
