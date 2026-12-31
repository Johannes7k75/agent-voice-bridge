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
      title: t('mcp.call.start.title'),
      description: t('mcp.call.start.description'),
      inputSchema: z.object({
        assistant: z
          .enum(['claude', 'chatgpt'])
          .default('claude')
          .describe(t('mcp.call.start.assistant')),
        showWindow: z.boolean().default(true).describe(t('mcp.call.start.showWindow')),
      }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async ({ assistant, showWindow }, context) => {
      call.start(assistant, showWindow);
      if (!longRunning.isSupported(context)) {
        return answer({ ...call.status, next: t('mcp.call.start.next') });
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
        return failure([t('mcp.call.start.failed'), text, ...problems].join('\n'));
      });
    },
  );

  server.registerTool(
    'voice_call_status',
    {
      title: t('mcp.call.status.title'),
      description: t('mcp.call.status.description'),
      annotations: { readOnlyHint: true },
    },
    () => answer(call.status),
  );

  server.registerTool(
    'stop_voice_call',
    {
      title: t('mcp.call.stop.title'),
      description: t('mcp.call.stop.description'),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async () => {
      await call.stop();
      return answer(call.status);
    },
  );
}
