import { runProgram } from '../shared/programs.ts';
import { sleep } from '../shared/sleep.ts';
import { type AudioGraph, readAudioGraph } from './audio-graph.ts';

const SETTLE_MS = 200;

export interface VirtualSink {
  name: string;
  /** Name shown in audio settings. */
  label: string;
}

/** Access to the running system. Tests put a stand-in here. */
export interface SinkSystem {
  readGraph(): Promise<AudioGraph>;
  pactl(...args: string[]): Promise<string>;
}

const realSystem: SinkSystem = {
  readGraph: () => readAudioGraph(),
  pactl: (...args) => runProgram('pactl', args),
};

/** Temporary audio devices of one call. Default devices and existing ones are never changed. */
export class VirtualSinks {
  readonly #sinks: readonly VirtualSink[];
  readonly #reuseExisting: boolean;
  readonly #system: SinkSystem;
  readonly #moduleIds: string[] = [];

  /** With `reuseExisting`, devices that are already there are used and stay afterwards. */
  constructor(sinks: readonly VirtualSink[], { reuseExisting = false, system = realSystem } = {}) {
    this.#sinks = sinks;
    this.#reuseExisting = reuseExisting;
    this.#system = system;
  }

  async create(): Promise<void> {
    const missing = await this.#missingSinks();
    if (!missing.length) return;
    const defaultsBefore = await this.#defaultDevices();
    for (const { name, label } of missing) {
      const output = await this.#system.pactl(
        'load-module',
        'module-null-sink',
        `sink_name=${name}`,
        `sink_properties=device.description=${label}`,
      );
      const moduleId = output.trim();
      if (!/^\d+$/.test(moduleId)) {
        throw new Error('Audiogerät konnte nicht eindeutig erstellt werden.');
      }
      this.#moduleIds.push(moduleId);
    }
    if ((await this.#defaultDevices()) !== defaultsBefore) {
      throw new Error(
        'Standard-Audiogerät wurde geändert; Abbruch und Rückbau der neu erstellten Geräte.',
      );
    }
    await sleep(SETTLE_MS);
  }

  /** Removes exactly the devices created here, the newest first. */
  async remove(): Promise<void> {
    for (let id = this.#moduleIds.pop(); id !== undefined; id = this.#moduleIds.pop()) {
      await this.#system.pactl('unload-module', id).catch(() => {});
    }
  }

  async #missingSinks(): Promise<VirtualSink[]> {
    const taken = new Set((await this.#system.readGraph()).nodes.map((node) => node.name));
    const missing = this.#sinks.filter(({ name }) => !taken.has(name));
    if (!this.#reuseExisting && missing.length < this.#sinks.length) {
      throw new Error('Claude-Audiogeräte existieren bereits. Kein automatischer Eingriff.');
    }
    return missing;
  }

  async #defaultDevices(): Promise<string> {
    const sink = await this.#system.pactl('get-default-sink');
    const source = await this.#system.pactl('get-default-source');
    return `${sink.trim()}\n${source.trim()}`;
  }
}
