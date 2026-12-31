import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { t } from '../i18n.ts';
import { sleep } from '../shared/sleep.ts';

const KEPT_MESSAGES = 500;
const LOCK_TIMEOUT_MS = 300_000;
const LOCK_RETRY_MS = 200;
const PRIVATE_FILE = 0o600;

export type ReportedStatus = 'started' | 'done' | 'failed';

export interface MessageRecord {
  user: string;
  channel: string;
  status?: ReportedStatus;
}

/** What has been read so far. Holds only ids, never any text. */
export interface ReadState {
  /** Direct message channel per user. */
  channels: Record<string, string>;
  /** Last message seen per user. */
  cursors: Record<string, string>;
  /** Delivered messages, so that a status can be sent to their author. */
  messages: Record<string, MessageRecord>;
}

/** Keeps the read state in a file that several sessions can share. */
export class ReadStateFile {
  readonly #path: string;
  readonly #lockPath: string;

  constructor(path: string) {
    this.#path = path;
    this.#lockPath = `${path}.lock`;
  }

  read(): ReadState {
    const saved = readIfExists(this.#path);
    return {
      channels: {},
      cursors: {},
      messages: {},
      ...(saved ? (JSON.parse(saved) as Partial<ReadState>) : {}),
    };
  }

  write(state: ReadState): void {
    const ids = Object.keys(state.messages).sort(compareIds);
    for (const id of ids.slice(0, -KEPT_MESSAGES)) {
      delete state.messages[id];
    }
    // Replaced in one step, so that a crash never leaves half a file.
    const temporaryPath = `${this.#path}.tmp`;
    writeFileSync(temporaryPath, JSON.stringify(state), { mode: PRIVATE_FILE });
    renameSync(temporaryPath, this.#path);
  }

  /** Several sessions can run at once; each message must reach only one of them. */
  async exclusively<T>(work: () => Promise<T>): Promise<T> {
    await this.#lock();
    try {
      return await work();
    } finally {
      rmSync(this.#lockPath, { force: true });
    }
  }

  async #lock(): Promise<void> {
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    while (!this.#tryLock()) {
      if (this.#isLockAbandoned()) {
        rmSync(this.#lockPath, { force: true });
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(t`Another session is reading direct messages and has not finished.`);
      }
      await sleep(LOCK_RETRY_MS);
    }
  }

  #tryLock(): boolean {
    try {
      writeFileSync(this.#lockPath, String(process.pid), { flag: 'wx', mode: PRIVATE_FILE });
      return true;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') {
        throw error;
      }
      return false;
    }
  }

  #isLockAbandoned(): boolean {
    const processId = Number(readIfExists(this.#lockPath));
    if (!processId) {
      return false;
    } // Just being written or already gone.
    try {
      process.kill(processId, 0);
      return false;
    } catch (error) {
      return errorCode(error) === 'ESRCH';
    }
  }
}

/** Discord ids are numbers in the order of time, but too large for `number`. */
export function compareIds(a: string, b: string): number {
  const difference = BigInt(a) - BigInt(b);
  if (difference === 0n) {
    return 0;
  }
  return difference < 0n ? -1 : 1;
}

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      throw error;
    }
    return null;
  }
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}
