import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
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
      title: 'Assistenten in den Discord-Sprachkanal holen',
      description:
        'Verbindet den Sprachanruf der Claude- oder ChatGPT-App mit dem Discord-Sprachkanal. ' +
        'Nur aufrufen, wenn der Nutzer dieser Sitzung es ausdrücklich möchte. Verlangt es eine ' +
        'Direktnachricht, muss er es hier erst bestätigen. Ein schon laufender Sprachanruf wird ' +
        'sofort verbunden, sonst hat der Nutzer fünf Minuten Zeit, ihn in der App zu ' +
        'beginnen. Das Ergebnis kommt, sobald der Bot verbunden ist oder der Start gescheitert ist.',
      inputSchema: z.object({
        assistant: z.enum(['claude', 'chatgpt']).default('claude').describe('Wessen Sprachanruf'),
        showWindow: z.boolean().default(true).describe('Das Fenster der Bridge öffnen'),
      }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async ({ assistant, showWindow }, context) => {
      call.start(assistant, showWindow);
      if (!longRunning.isSupported(context)) {
        return answer({ ...call.status, next: 'Mit voice_call_status nachsehen, ob es klappt.' });
      }
      return longRunning.run(context, LONGEST_START_MS, async (signal) => {
        const cancel = () => void call.stop();
        signal.addEventListener('abort', cancel);
        try {
          const isConnected = await call.waitUntilConnected();
          if (isConnected) return answer(call.status);
        } finally {
          // A connected call goes on, even when the task is forgotten.
          signal.removeEventListener('abort', cancel);
        }
        const { text, problems } = call.status;
        return failure(['Kein Anruf verbunden.', text, ...problems].join('\n'));
      });
    },
  );

  server.registerTool(
    'voice_call_status',
    {
      title: 'Stand des Sprachanrufs',
      description:
        'Zeigt, ob der hier gestartete Anruf verbunden ist, wer im Sprachkanal ist und welche ' +
        'Probleme es gab. phase ist „stopped“, wenn keiner läuft.',
      annotations: { readOnlyHint: true },
    },
    () => answer(call.status),
  );

  server.registerTool(
    'stop_voice_call',
    {
      title: 'Discord-Sprachkanal verlassen',
      description:
        'Beendet den hier gestarteten Anruf. Der Bot verlässt den Sprachkanal, und alle ' +
        'Audioverbindungen werden zurückgestellt.',
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async () => {
      await call.stop();
      return answer(call.status);
    },
  );
}
