import { t } from '../i18n.ts';
import { sleep } from '../shared/sleep.ts';

const API_URL = 'https://discord.com/api/v10';
const TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;
const MAX_RATE_LIMIT_WAITS = 5;
const DEFAULT_RATE_LIMIT_SECONDS = 5;

export interface DiscordAttachment {
  filename: string;
  content_type?: string;
  size: number;
  url: string;
}

export interface DiscordMessage {
  id: string;
  type: number;
  author: { id: string; bot?: boolean };
  timestamp: string;
  content?: string;
  attachments?: DiscordAttachment[];
  referenced_message?: { author: { id: string }; content?: string } | null;
  message_snapshots?: { message: Pick<DiscordMessage, 'content' | 'attachments'> }[];
}

/**
 * One request to Discord's web interface. `repeat` marks requests that may safely be sent again;
 * for all others a lost answer must not lead to a message being sent twice.
 */
export type DiscordCall = <T>(
  method: 'GET' | 'POST',
  path: string,
  body?: object,
  options?: { repeat?: boolean },
) => Promise<T>;

export class DiscordError extends Error {
  /** True for outages that may be over in a moment. */
  readonly temporary: boolean;
  /** The answer of the web server, if there was one. */
  readonly status: number | undefined;

  constructor(message: string, temporary: boolean, status?: number) {
    super(message);
    this.temporary = temporary;
    this.status = status;
  }
}

interface ApiProblem {
  message?: string;
  retry_after?: number;
}

interface Answer {
  response: Response;
  data: unknown;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Plain web requests work without a voice call and next to a running bridge. */
export function createDiscordCall(
  token: string,
  { fetch = globalThis.fetch, pause = sleep }: { fetch?: Fetch; pause?: typeof sleep } = {},
): DiscordCall {
  const send = async (method: string, path: string, body?: object): Promise<Answer | null> => {
    try {
      const response = await fetch(API_URL + path, {
        method,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
      });
      return { response, data: await response.json() };
    } catch {
      return null; // The original error could contain the request and with it the token.
    }
  };

  return async <T>(
    method: 'GET' | 'POST',
    path: string,
    body?: object,
    { repeat = method === 'GET' }: { repeat?: boolean } = {},
  ): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      const answer = await send(method, path, body);
      if (answer?.response.ok && answer.data) {
        return answer.data as T;
      }

      const status = answer?.response.status;
      const problem = answer?.data as ApiProblem | null | undefined;
      // A rate-limited request was not carried out, so it may always be repeated.
      if (status === 429 && attempt <= MAX_RATE_LIMIT_WAITS) {
        await pause(((problem?.retry_after ?? DEFAULT_RATE_LIMIT_SECONDS) + 0.5) * 1000);
        continue;
      }
      const temporary =
        !answer || answer.response.ok || status === 429 || answer.response.status >= 500;
      if (temporary && repeat && attempt < MAX_ATTEMPTS) {
        await pause(attempt * 1000);
        continue;
      }
      throw new DiscordError(
        t('messages.discordFailed', { method, problem: describe(status, problem) }),
        temporary,
        status,
      );
    }
  };
}

function describe(status: number | undefined, problem: ApiProblem | null | undefined): string {
  if (status === undefined) {
    return t('messages.noConnection');
  }
  return problem?.message ? `HTTP ${status}, ${problem.message}` : `HTTP ${status}`;
}
