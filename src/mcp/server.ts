import { McpServer } from '@modelcontextprotocol/server';
import type { SkillsExtension } from '@modelcontextprotocol/server/ext/skills';
import { t } from '../i18n.ts';
import { registerCallTools } from './call-tools.ts';
import type { LongRunning } from './long-running.ts';
import { type MessageToolsOptions, registerMessageTools } from './message-tools.ts';
import type { VoiceCall } from './voice-call.ts';

/** For clients that do not load skills. The skill explains the same in detail. */
const INSTRUCTIONS = t('mcp.instructions');

export interface BridgeServerParts extends MessageToolsOptions {
  call: VoiceCall;
  longRunning: LongRunning;
  skills: SkillsExtension;
}

export function createBridgeServer(parts: BridgeServerParts): McpServer {
  const { call, longRunning, skills } = parts;
  const server = new McpServer(
    { name: 'dot-voice-bridge', title: 'Agent Voice Bridge', version: '0.3.0' },
    { instructions: INSTRUCTIONS, extensions: [longRunning.extension, skills] },
  );
  registerMessageTools(server, parts, longRunning);
  registerCallTools(server, call, longRunning);
  return server;
}
