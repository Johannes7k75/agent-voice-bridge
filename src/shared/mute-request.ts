import type { Readable } from 'node:stream';

/** What the window and the modes send to mute somebody, as one JSON line or message. */
export interface MuteRequest {
  type: 'mute';
  muted: boolean;
  /** Only this person, as shown in the window. Everybody if it is missing. */
  name?: string;
  /** The other direction: nobody in the channel hears the assistant. */
  target?: 'assistant';
}

export function isMuteRequest(message: unknown): message is MuteRequest {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === 'mute' &&
    'muted' in message &&
    typeof message.muted === 'boolean' &&
    (!('name' in message) || typeof message.name === 'string') &&
    (!('target' in message) || message.target === 'assistant')
  );
}

/** Calls the listener for every request in the input. Anything else is ignored. */
export function readMuteRequests(input: Readable, onRequest: (request: MuteRequest) => void): void {
  let rest = '';
  input.on('data', (chunk: Buffer | string) => {
    const lines = (rest + chunk.toString()).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const request = parse(line);
      if (isMuteRequest(request)) onRequest(request);
    }
  });
}

function parse(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
