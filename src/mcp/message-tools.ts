import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  type DirectMessages,
  type IncomingMessage,
  STATUSES,
} from '../direct-messages/direct-messages.ts';
import { type StartListener, waitForMessages } from '../direct-messages/listener.ts';
import { t } from '../i18n.ts';
import { answer } from './answer.ts';
import type { LongRunning } from './long-running.ts';

const MINUTE_MS = 60_000;
const MAX_TIMEOUT_MINUTES = 1440;
/** Clients without tasks often give up on a call after a minute. */
const LONGEST_PLAIN_WAIT_MS = 50_000;

const ABOUT_MESSAGES = t('mcp.messages.about');

export interface MessageToolsOptions {
  /** Opened only when needed, so that the voice call also works without any people set up. */
  openMessages: () => DirectMessages;
  startListener: StartListener;
}

export function registerMessageTools(
  server: McpServer,
  { openMessages, startListener }: MessageToolsOptions,
  longRunning: LongRunning,
): void {
  server.registerTool(
    'check_messages',
    {
      title: t('mcp.messages.check.title'),
      description: t('mcp.messages.check.description', { about: ABOUT_MESSAGES }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async (context) =>
      answer({ messages: await collectMessages(openMessages(), context.mcpReq.signal) }),
  );

  server.registerTool(
    'wait_for_message',
    {
      title: t('mcp.messages.wait.title'),
      description: t('mcp.messages.wait.description', { about: ABOUT_MESSAGES }),
      inputSchema: z.object({
        timeoutMinutes: z.number().positive().max(MAX_TIMEOUT_MINUTES).default(60),
      }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async ({ timeoutMinutes }, context) => {
      const direct = openMessages();
      const wait = async (timeoutMs: number, signal: AbortSignal) => {
        let messages: IncomingMessage[] = [];
        const check = async () => {
          messages = await collectMessages(direct, signal);
          return messages.length > 0;
        };
        await waitForMessages({ check, startListener, timeoutMs, signal });
        return answer({ messages });
      };

      const timeoutMs = timeoutMinutes * MINUTE_MS;
      if (longRunning.isSupported(context)) {
        return longRunning.run(context, timeoutMs, (signal) => wait(timeoutMs, signal));
      }
      return wait(Math.min(timeoutMs, LONGEST_PLAIN_WAIT_MS), context.mcpReq.signal);
    },
  );

  server.registerTool(
    'send_status',
    {
      title: t('mcp.messages.status.title'),
      description: t('mcp.messages.status.description'),
      inputSchema: z.object({
        messageId: z.string().describe(t('mcp.messages.status.messageId')),
        status: z.enum(STATUSES),
        text: z.string().optional().describe(t('mcp.messages.status.text')),
      }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async ({ messageId, status, text }) =>
      answer(await openMessages().sendStatus(messageId, status, text)),
  );

  server.registerTool(
    'send_message',
    {
      title: t('mcp.messages.send.title'),
      description: t('mcp.messages.send.description'),
      inputSchema: z.object({
        to: z.string().describe(t('mcp.messages.send.recipient')),
        text: z.string(),
      }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async ({ to, text }) => answer(await openMessages().sendMessage(to, text)),
  );
}

/**
 * Messages already taken are returned even if a later one fails, because they count as read.
 * Once the client is gone nothing more is taken.
 */
async function collectMessages(
  direct: DirectMessages,
  signal: AbortSignal,
): Promise<IncomingMessage[]> {
  const messages: IncomingMessage[] = [];
  try {
    await direct.check((message) => {
      signal.throwIfAborted();
      messages.push(message);
    });
  } catch (error) {
    if (!messages.length) {
      throw error;
    }
  }
  return messages;
}
