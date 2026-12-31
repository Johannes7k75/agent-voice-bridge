import { t } from '../i18n.ts';
import { runProgram } from '../shared/programs.ts';
import { sleep } from '../shared/sleep.ts';
import { type AudioGraph, readAudioGraph } from './audio-graph.ts';
import type { JournalSink, SinkJournal } from './audio-journal.ts';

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

export const realSinkSystem: SinkSystem = {
  readGraph: () => readAudioGraph(),
  pactl: (...args) => runProgram('pactl', args),
};

/** Temporary audio devices of one call. Default devices and existing ones are never changed. */
export class VirtualSinks {
  readonly #sinks: readonly VirtualSink[];
  readonly #reuseExisting: boolean;
  readonly #system: SinkSystem;
  readonly #moduleIds: string[] = [];
  #journal: SinkJournal | undefined;

  /** With `reuseExisting`, devices that are already there are used and stay afterwards. */
  constructor(
    sinks: readonly VirtualSink[],
    { reuseExisting = false, system = realSinkSystem } = {},
  ) {
    this.#sinks = sinks;
    this.#reuseExisting = reuseExisting;
    this.#system = system;
  }

  /** Each device is noted in the journal before it is created. */
  async create(journal?: SinkJournal): Promise<void> {
    this.#journal = journal;
    const graph = await this.#system.readGraph();
    const missing = this.#missingSinks(graph);
    if (!missing.length) {
      return;
    }
    const defaultsBefore = await this.#defaultDevices();
    for (const sink of missing) {
      await this.#load(sink, graph, journal);
    }
    if ((await this.#defaultDevices()) !== defaultsBefore) {
      throw new Error(
        t`The default audio device changed; aborting and removing newly created devices.`,
      );
    }
    await sleep(SETTLE_MS);
    if (journal) {
      await this.#noteSerials(journal);
    }
  }

  /** Removes exactly the devices created here, the newest first. */
  async remove(): Promise<void> {
    for (let id = this.#moduleIds.pop(); id !== undefined; id = this.#moduleIds.pop()) {
      const moduleId = id;
      await this.#system.pactl('unload-module', moduleId).then(
        () => this.#journal?.sinkRemoved(moduleId),
        // It stays in the journal, so the next start tries again.
        () => {},
      );
    }
  }

  async #load(
    { name, label }: VirtualSink,
    graph: AudioGraph,
    journal?: SinkJournal,
  ): Promise<void> {
    const parameters = [`sink_name=${name}`, `sink_properties=device.description=${label}`];
    const argument = parameters.join(' ');
    const otherModules = journal
      ? (await listNullSinks(this.#system)).map((module) => module.id)
      : [];
    journal?.planSink({ name, argument, otherModules }, graph.server);
    try {
      const output = await this.#system.pactl('load-module', 'module-null-sink', ...parameters);
      const moduleId = output.trim();
      if (!/^\d+$/.test(moduleId)) {
        throw new Error(t`The audio device could not be created unambiguously.`);
      }
      this.#noteModule(name, moduleId);
    } catch (error) {
      if (journal) {
        await this.#checkFailedLoad(name, argument, otherModules);
      }
      throw error;
    }
  }

  #noteModule(name: string, moduleId: string): void {
    this.#moduleIds.push(moduleId);
    this.#journal?.sinkCreated(name, moduleId);
  }

  /** `pactl` may fail or take too long although the device was created. */
  async #checkFailedLoad(
    name: string,
    argument: string,
    otherModules: readonly string[],
  ): Promise<void> {
    const modules = await listNullSinks(this.#system).catch(() => null);
    if (!modules) {
      return;
    }
    const added = modules.filter(
      (module) => module.argument === argument && !otherModules.includes(module.id),
    );
    const [module] = added;
    if (!module) {
      this.#journal?.sinkFailed(name);
    } else if (added.length === 1) {
      this.#noteModule(name, module.id);
    }
  }

  async #noteSerials(journal: SinkJournal): Promise<void> {
    const { nodes } = await this.#system.readGraph();
    for (const { name, properties, serial } of nodes) {
      const moduleId = String(properties['pulse.module.id']);
      if (name && typeof serial === 'number' && this.#moduleIds.includes(moduleId)) {
        journal.sinkSettled(name, serial);
      }
    }
  }

  #missingSinks(graph: AudioGraph): VirtualSink[] {
    const taken = new Set(graph.nodes.map((node) => node.name));
    const missing = this.#sinks.filter(({ name }) => !taken.has(name));
    if (!this.#reuseExisting && missing.length < this.#sinks.length) {
      throw new Error(t`Claude audio devices already exist. No automatic changes were made.`);
    }
    return missing;
  }

  async #defaultDevices(): Promise<string> {
    const sink = await this.#system.pactl('get-default-sink');
    const source = await this.#system.pactl('get-default-source');
    return `${sink.trim()}\n${source.trim()}`;
  }
}

export interface NullSinkModule {
  id: string;
  argument: string;
}

export async function listNullSinks(system: Pick<SinkSystem, 'pactl'>): Promise<NullSinkModule[]> {
  const list = await system.pactl('list', 'short', 'modules');
  return [...list.matchAll(/^(\d+)\tmodule-null-sink\t(.*)$/gm)].map(
    ([, id = '', argument = '']) => ({
      id,
      argument: argument.trim(),
    }),
  );
}

/**
 * Finds the module of a device in a journal, but only if it is certainly the same one. Someone may
 * have created a device of the same name since then, perhaps even with the same module id.
 */
export function findOwnModule(
  sink: JournalSink,
  graph: AudioGraph,
  modules: readonly NullSinkModule[],
): string | undefined {
  if (sink.server === undefined || sink.server !== graph.server) {
    return undefined;
  }
  const alike = modules.filter(
    ({ argument }) =>
      argument === sink.argument && argument.split(/\s+/).includes(`sink_name=${sink.name}`),
  );
  if (sink.moduleId === undefined) {
    const added = alike.filter(({ id }) => !sink.otherModules.includes(id));
    return added.length === 1 ? added[0]?.id : undefined;
  }
  const isSameNode =
    sink.serial === undefined ||
    graph.nodes.some((node) => node.name === sink.name && node.serial === sink.serial);
  return isSameNode ? alike.find(({ id }) => id === sink.moduleId)?.id : undefined;
}
