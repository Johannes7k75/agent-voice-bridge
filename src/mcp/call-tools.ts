import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { t } from '../i18n.ts';
import { answer, failure } from './answer.ts';
import type { LongRunning } from './long-running.ts';
import type { VoiceCall } from './voice-call.ts';

/** Five minutes of waiting for the call, and a little for connecting. */
const LONGEST_START_MS = 7 * 60_000;

export function registerCallTools(
  server: McpServer,
  call: VoiceCall,
  longRunning: LongRunning,
): void {
  server.registerTool(
    'start_voice_call',
    {
      title: t`Connect the assistant to the Discord voice channel`,
      description:
        t`Connects a Claude or ChatGPT app voice call to the Discord voice channel. ` +
        t`Call only at the explicit request of the user in this session. If requested by a ` +
        t`direct message, the user must confirm here first. An existing voice call is ` +
        t`connected immediately; otherwise the user has five minutes to ` +
        t`start one in the app. Returns when the bot is connected or startup has failed.`,
      inputSchema: z.object({
        assistant: z
          .enum(['claude', 'chatgpt'])
          .default('claude')
          .describe(t`Which assistant's voice call`),
        showWindow: z
          .boolean()
          .default(true)
          .describe(t`Open the bridge window`),
      }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async ({ assistant, showWindow }, context) => {
      call.start(assistant, showWindow);
      if (!longRunning.isSupported(context)) {
        return answer({ ...call.status, next: t`Use voice_call_status to check progress.` });
      }
      return longRunning.run(context, LONGEST_START_MS, async (signal) => {
        const cancel = () => void call.stop();
        signal.addEventListener('abort', cancel);
        try {
          const isConnected = await call.waitUntilConnected();
          if (isConnected) {
            return answer(call.status);
          }
        } finally {
          // A connected call goes on, even when the task is forgotten.
          signal.removeEventListener('abort', cancel);
        }
        const { text, problems } = call.status;
        return failure([t`No call connected.`, text, ...problems].join('\n'));
      });
    },
  );

  server.registerTool(
    'voice_call_status',
    {
      title: t`Voice call status`,
      description:
        t`Shows whether the call started here is connected, who is in the voice channel and which ` +
        t`problems occurred. phase is stopped when no call is running.`,
      annotations: { readOnlyHint: true },
    },
    () => answer(call.status),
  );

  server.registerTool(
    'stop_voice_call',
    {
      title: t`Leave the Discord voice channel`,
      description:
        t`Ends the call started here. The bot leaves the voice channel and all ` +
        t`audio connections are restored.`,
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async () => {
      await call.stop();
      return answer(call.status);
    },
  );
}
