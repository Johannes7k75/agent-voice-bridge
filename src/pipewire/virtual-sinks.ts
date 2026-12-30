import { runProgram } from '../shared/programs.ts';
import { sleep } from '../shared/sleep.ts';
import { readAudioGraph } from './audio-graph.ts';

const SETTLE_MS = 200;

export interface VirtualSink {
  name: string;
  /** Name shown in audio settings. */
  label: string;
}

/** Temporary audio devices of one call. Default devices and existing ones are never changed. */
export class VirtualSinks {
  readonly #sinks: readonly VirtualSink[];
  readonly #moduleIds: string[] = [];

  constructor(sinks: readonly VirtualSink[]) {
    this.#sinks = sinks;
  }

  async create(): Promise<void> {
    await this.#assertNamesAreFree();
    const defaultsBefore = await defaultDevices();
    for (const { name, label } of this.#sinks) {
      const output = await runProgram('pactl', [
        'load-module',
        'module-null-sink',
        `sink_name=${name}`,
        `sink_properties=device.description=${label}`,
      ]);
      const moduleId = output.trim();
      if (!/^\d+$/.test(moduleId)) {
        throw new Error('Audiogerät konnte nicht eindeutig erstellt werden.');
      }
      this.#moduleIds.push(moduleId);
    }
    if ((await defaultDevices()) !== defaultsBefore) {
      throw new Error(
        'Standard-Audiogerät wurde geändert; Abbruch und Rückbau der neu erstellten Geräte.',
      );
    }
    await sleep(SETTLE_MS);
  }

  /** Removes exactly the devices created here, the newest first. */
  async remove(): Promise<void> {
    for (let id = this.#moduleIds.pop(); id !== undefined; id = this.#moduleIds.pop()) {
      await runProgram('pactl', ['unload-module', id]).catch(() => {});
    }
  }

  async #assertNamesAreFree(): Promise<void> {
    const taken = new Set((await readAudioGraph()).nodes.map((node) => node.name));
    if (this.#sinks.some(({ name }) => taken.has(name))) {
      throw new Error('Claude-Audiogeräte existieren bereits. Kein automatischer Eingriff.');
    }
  }
}

async function defaultDevices(): Promise<string> {
  const sink = await runProgram('pactl', ['get-default-sink']);
  const source = await runProgram('pactl', ['get-default-source']);
  return `${sink.trim()}\n${source.trim()}`;
}
