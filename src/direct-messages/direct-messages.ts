import { t } from '../i18n.ts';
import { errorMessage } from '../shared/errors.ts';
import type { DirectMessageConfig } from './config.ts';
import type { DiscordAttachment, DiscordCall, DiscordMessage } from './discord-api.ts';
import { compareIds, type ReadStateFile, type ReportedStatus } from './read-state.ts';

const PAGE_SIZE = 100;
const MAX_TEXT_LENGTH = 2000;
const MAX_QUOTE_LENGTH = 300;

/** Discord's message types for a normal message and a reply. */
const READABLE_TYPES = [0, 19];

export const STATUSES = ['started', 'update', 'done', 'failed'] as const;
export type Status = (typeof STATUSES)[number];

const STATUS_TEXTS: Record<Status, string> = {
  started: t`I am working on it now.`,
  update: '',
  done: t`Done.`,
  failed: t`It did not work.`,
};

/** A message as it is handed to Claude. */
export interface IncomingMessage {
  id: string;
  from: string;
  /** False: for information only, Claude must not treat it as a task. */
  mayAssignWork: boolean;
  time: string;
  text: string;
  inReplyTo?: { from: string; text: string };
  forwarded?: string[];
  attachments: IncomingAttachment[];
}

export interface IncomingAttachment {
  name: string;
  type: string;
  bytes: number;
  url: string;
  transcript?: string;
  transcriptError?: string;
}

export interface SentMessage {
  to: string;
  content: string;
}

export interface DirectMessagesOptions {
  config: DirectMessageConfig;
  call: DiscordCall;
  state: ReadStateFile;
  /** Turns a voice message into text. */
  transcribe: (file: DiscordAttachment) => Promise<string>;
}

/** Direct messages to the Claude bot: reads new ones and answers their author with a status. */
export class DirectMessages {
  readonly #config: DirectMessageConfig;
  readonly #call: DiscordCall;
  readonly #state: ReadStateFile;
  readonly #transcribe: DirectMessagesOptions['transcribe'];

  constructor(options: DirectMessagesOptions) {
    this.#config = options.config;
    this.#call = options.call;
    this.#state = options.state;
    this.#transcribe = options.transcribe;
  }

  /** Hands over every new message exactly once, oldest first. Returns how many there were. */
  check(deliver: (message: IncomingMessage) => void | Promise<void>): Promise<number> {
    return this.#state.exclusively(async () => {
      const state = this.#state.read();
      let delivered = 0;
      for (const userId of this.#config.people.keys()) {
        const channel = (state.channels[userId] ??= await this.#openChannel(userId));
        for (const message of await this.#unread(channel, state.cursors[userId])) {
          if (message.author.id === userId && READABLE_TYPES.includes(message.type)) {
            await deliver(await this.#describe(message));
            delivered++;
            state.messages[message.id] = { user: userId, channel };
          }
          // Saved only after the handover: a crash repeats a message instead of losing it.
          state.cursors[userId] = message.id;
          this.#state.write(state);
        }
        state.cursors[userId] ??= '0';
      }
      this.#state.write(state);
      return delivered;
    });
  }

  /** Answers a message that was read before. The recipient is never chosen by the caller. */
  async sendStatus(messageId: string, status: string, note = ''): Promise<SentMessage> {
    if (!isStatus(status)) {
      throw new Error(t`Status must be one of ${STATUSES.join(', ')}.`);
    }
    const content = statusText(status, note);
    return this.#state.exclusively(async () => {
      const state = this.#state.read();
      const record = Object.hasOwn(state.messages, messageId)
        ? state.messages[messageId]
        : undefined;
      if (!record) {
        throw new Error(t`This message was not read with check or wait.`);
      }
      const name = this.#config.people.get(record.user) ?? t`This person`;
      this.#assertMayReceive(record.user, name);
      if (status !== 'update') {
        assertNotReported(record.status, status);
      }

      await this.#call('POST', `/channels/${record.channel}/messages`, {
        content,
        message_reference: { message_id: messageId, fail_if_not_exists: false },
        allowed_mentions: { parse: [] },
      });
      if (status !== 'update') {
        record.status = status;
        this.#state.write(state);
      }
      return { to: name, content };
    });
  }

  /** Writes to somebody without a message to answer. Only the same people can be reached. */
  async sendMessage(to: string, text: string): Promise<SentMessage> {
    const content = checkedText(text.trim());
    const person = [...this.#config.people].find(([, name]) => name === to);
    if (!person) {
      const known = [...this.#config.people.values()].join(', ');
      throw new Error(t`${to} is unknown; known recipients: ${known}. Nothing was sent.`);
    }
    const [userId, name] = person;
    this.#assertMayReceive(userId, name);
    const channel = await this.#openChannel(userId);
    await this.#call('POST', `/channels/${channel}/messages`, {
      content,
      allowed_mentions: { parse: [] },
    });
    return { to: name, content };
  }

  #assertMayReceive(userId: string, name: string): void {
    if (this.#config.mayAssignWork.has(userId)) {
      return;
    }
    throw new Error(t`${name} may not assign work. Nothing was sent.`);
  }

  async #openChannel(userId: string): Promise<string> {
    const body = { recipient_id: userId };
    // Discord returns the same channel each time, so this may be repeated.
    const channel = await this.#call<{ id: string }>('POST', '/users/@me/channels', body, {
      repeat: true,
    });
    return channel.id;
  }

  async #unread(channel: string, cursor: string | undefined): Promise<DiscordMessage[]> {
    const path = `/channels/${channel}/messages?limit=${PAGE_SIZE}`;
    if (!cursor) {
      return sinceLastAnswer(await this.#page(path));
    }

    const messages: DiscordMessage[] = [];
    for (let after = cursor; ;) {
      const page = await this.#page(`${path}&after=${after}`);
      messages.push(...page);
      const last = page.at(-1);
      if (!last || page.length < PAGE_SIZE) {
        return messages;
      }
      after = last.id;
    }
  }

  /** One page of messages, oldest first. */
  async #page(path: string): Promise<DiscordMessage[]> {
    const messages = await this.#call<DiscordMessage[]>('GET', path);
    return messages.sort((a, b) => compareIds(a.id, b.id));
  }

  async #describe(message: DiscordMessage): Promise<IncomingMessage> {
    const userId = message.author.id;
    const from = this.#config.people.get(userId) ?? userId;
    const repliedTo = message.referenced_message;
    const forwarded = (message.message_snapshots ?? []).map((snapshot) => snapshot.message);
    const files = [message, ...forwarded].flatMap(({ attachments }) => attachments ?? []);

    const attachments: IncomingAttachment[] = [];
    for (const file of files) {
      attachments.push(await this.#describeAttachment(file));
    }
    return {
      id: message.id,
      from,
      mayAssignWork: this.#config.mayAssignWork.has(userId),
      time: message.timestamp,
      text: message.content ?? '',
      ...(repliedTo && {
        inReplyTo: {
          from: repliedTo.author.id === userId ? from : 'Bot',
          text: (repliedTo.content ?? '').slice(0, MAX_QUOTE_LENGTH),
        },
      }),
      // Kept apart, because the author did not write it.
      ...(forwarded.length && { forwarded: forwarded.map(({ content }) => content ?? '') }),
      attachments,
    };
  }

  async #describeAttachment(file: DiscordAttachment): Promise<IncomingAttachment> {
    const attachment: IncomingAttachment = {
      name: file.filename,
      type: file.content_type ?? t`unknown`,
      bytes: file.size,
      url: file.url,
    };
    if (!file.content_type?.startsWith('audio/')) {
      return attachment;
    }
    try {
      return { ...attachment, transcript: await this.#transcribe(file) };
    } catch (error) {
      return { ...attachment, transcriptError: errorMessage(error) };
    }
  }
}

/**
 * For the very first look: whatever came before the bot's last answer counts as dealt with. That
 * answer itself stays in, so that the cursor moves up to it.
 */
function sinceLastAnswer(messages: DiscordMessage[]): DiscordMessage[] {
  const lastAnswer = messages.findLastIndex(({ author }) => author.bot);
  return messages.slice(Math.max(lastAnswer, 0));
}

function isStatus(value: string): value is Status {
  return Object.hasOwn(STATUS_TEXTS, value);
}

function statusText(status: Status, note: string): string {
  return checkedText([STATUS_TEXTS[status], note.trim()].filter(Boolean).join(' '));
}

function checkedText(content: string): string {
  if (!content) {
    throw new Error(t`The message needs text.`);
  }
  if (content.length > MAX_TEXT_LENGTH) {
    throw new Error(
      t`The text is too long (${content.length} of at most ${MAX_TEXT_LENGTH} characters).`,
    );
  }
  return content;
}

/** The start and the end are reported only once per message. */
function assertNotReported(reported: ReportedStatus | undefined, status: ReportedStatus): void {
  const isFinished = reported === 'done' || reported === 'failed';
  if (isFinished || reported === status) {
    throw new Error(t`This message already has status “${reported}”. Nothing was sent.`);
  }
}
