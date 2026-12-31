import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDirectMessageConfig } from '../../src/direct-messages/config.ts';
import {
  DirectMessages,
  type DirectMessagesOptions,
  type IncomingMessage,
} from '../../src/direct-messages/direct-messages.ts';
import type { DiscordCall, DiscordMessage } from '../../src/direct-messages/discord-api.ts';
import { ReadStateFile } from '../../src/direct-messages/read-state.ts';

export const ANNA = '111111111111111111';
export const BEN = '222222222222222222';
export const BOT = '999999999999999999';

export const SETTINGS = {
  DISCORD_BOT_TOKEN: 'secret-token',
  ALLOWED_USER_IDS: `${ANNA},${BEN}`,
  SPEAKER_LABELS: `${ANNA}:Anna,${BEN}:Ben`,
  DM_TASK_USER_IDS: ANNA,
};

export function message(
  id: number,
  userId: string,
  content = '',
  more: Partial<DiscordMessage> = {},
): DiscordMessage {
  return {
    id: String(id),
    type: 0,
    author: { id: userId, bot: userId === BOT },
    timestamp: '2026-12-30T20:00:00Z',
    content,
    attachments: [],
    ...more,
  };
}

interface SentMessage {
  channel: string;
  content: string;
  message_reference: { message_id: string };
  allowed_mentions: object;
}

/** A small stand-in for Discord with one channel per person, and a state file of its own. */
export class DirectMessageSetup implements Disposable {
  readonly anna: DiscordMessage[] = [];
  readonly ben: DiscordMessage[] = [];
  readonly sent: SentMessage[] = [];
  readonly statePath: string;
  readonly #directory = mkdtempSync(join(tmpdir(), 'dm-test-'));
  readonly #settings: Record<string, string>;
  readonly #transcribe: DirectMessagesOptions['transcribe'];

  constructor({
    settings = {},
    transcribe = async () => 'Gesprochener Text',
  }: {
    settings?: Partial<typeof SETTINGS>;
    transcribe?: DirectMessagesOptions['transcribe'];
  } = {}) {
    this.#settings = { ...SETTINGS, ...settings };
    this.#transcribe = transcribe;
    this.statePath = join(this.#directory, 'state.json');
  }

  /** Like a newly started session. */
  open(): DirectMessages {
    return new DirectMessages({
      config: parseDirectMessageConfig(this.#settings),
      call: this.#call,
      state: new ReadStateFile(this.statePath),
      transcribe: this.#transcribe,
    });
  }

  async read(): Promise<IncomingMessage[]> {
    const messages: IncomingMessage[] = [];
    const count = await this.open().check((incoming) => void messages.push(incoming));
    if (count !== messages.length) {
      throw new Error('check() counted wrong');
    }
    return messages;
  }

  [Symbol.dispose](): void {
    rmSync(this.#directory, { recursive: true, force: true });
  }

  readonly #call = (async (method: string, path: string, body?: object) => {
    if (path === '/users/@me/channels') {
      return { id: `c${(body as { recipient_id: string }).recipient_id}` };
    }
    const [, channel = '', query] = /^\/channels\/(\w+)\/messages(?:\?(.*))?$/.exec(path) ?? [];
    if (method === 'POST') {
      this.sent.push({ channel, ...body } as SentMessage);
      return {};
    }
    return this.#page(channel === `c${ANNA}` ? this.anna : this.ben, new URLSearchParams(query));
  }) as DiscordCall;

  /** Newest first, as Discord does it. */
  #page(messages: DiscordMessage[], query: URLSearchParams): DiscordMessage[] {
    const limit = Number(query.get('limit'));
    const after = query.get('after');
    const sorted = [...messages].sort((a, b) => Number(a.id) - Number(b.id));
    const page =
      after === null
        ? sorted.slice(-limit)
        : sorted.filter(({ id }) => Number(id) > Number(after)).slice(0, limit);
    return page.reverse();
  }
}
