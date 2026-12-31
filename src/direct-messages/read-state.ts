import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { t } from '../i18n.ts';
import { sleep } from '../shared/sleep.ts';
import { parseJson } from '../shared/values.ts';

const KEPT_MESSAGES = 500;
const LOCK_TIMEOUT_MS = 300_000;
const LOCK_RETRY_MS = 200;
const PRIVATE_FILE = 0o600;

const reportedStatusSchema = z.enum(['started', 'done', 'failed']);
const messageRecordSchema = z.object({
  user: z.string(),
  channel: z.string(),
  status: reportedStatusSchema.optional(),
});

/**
 * What has been read so far. Holds only ids, never any text. A missing or damaged part starts
 * empty, so that it cannot keep new messages from arriving.
 */
const readStateSchema = z.object({
  /** Direct message channel per user. */
  channels: z.record(z.string(), z.string()).catch(() => ({})),
  /** Last message seen per user. */
  cursors: z.record(z.string(), z.string()).catch(() => ({})),
  /** Delivered messages, so that a status can be sent to their author. */
  messages: z.record(z.string(), messageRecordSchema).catch(() => ({})),
});

export type ReportedStatus = z.infer<typeof reportedStatusSchema>;
export type ReadState = z.infer<typeof readStateSchema>;

/** Keeps the read state in a file that several sessions can share. */
export class ReadStateFile {
  readonly #path: string;
  readonly #lockPath: string;

  constructor(path: string) {
    this.#path = path;
    this.#lockPath = `${path}.lock`;
  }

  read(): ReadState {
    const saved = parseJson(readIfExists(this.#path) ?? '');
    return readStateSchema.safeParse(saved).data ?? readStateSchema.parse({});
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
        throw new Error(t('messages.otherSessionReading'));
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
