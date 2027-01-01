import { type ChildProcess, type ChildProcessByStdio, spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { t } from '../../i18n.ts';
import type { FailureHandler, SpawnOptions } from '../types.ts';

/** The helper programs that record and play raw PCM. If one of them ends, the bridge must stop. */
export class AudioProcesses {
  readonly #onFailure: FailureHandler;
  readonly #spawnOptions: SpawnOptions;
  readonly #children: ChildProcess[] = [];
  #closed = false;

  constructor(onFailure: FailureHandler, spawnOptions: SpawnOptions) {
    this.#onFailure = onFailure;
    this.#spawnOptions = spawnOptions;
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  startCapture(program: string, args: string[]): ChildProcessByStdio<null, Readable, Readable> {
    const child = spawn(program, args, {
      ...this.#spawnOptions,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.#watch(child, program);
    return child;
  }

  startPlayback(program: string, args: string[]): ChildProcessByStdio<Writable, null, Readable> {
    const child = spawn(program, args, {
      ...this.#spawnOptions,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    child.stdin.on('error', () => this.fail(t('devices.playbackInterrupted')));
    this.#watch(child, program);
    return child;
  }

  fail(reason: string): void {
    if (!this.#closed) {
      this.#onFailure(reason);
    }
  }

  close(): void {
    this.#closed = true;
    for (const child of this.#children) {
      child.stdin?.destroy();
      child.kill();
    }
  }

  #watch(child: ChildProcess, program: string): void {
    this.#children.push(child);
    child.on('error', () => this.fail(t('devices.processNotStarted', { program })));
    child.on('exit', (code) =>
      this.fail(t('devices.processEnded', { code: code ?? 'signal', program })),
    );
    child.stderr?.on('data', (output: Buffer) =>
      process.stderr.write(`[Audio] ${output.toString()}`),
    );
  }
}
