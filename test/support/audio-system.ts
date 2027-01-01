import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LeftoverSystem } from '../../src/platform/linux/modes/audio-leftovers.ts';
import {
  AudioGraph,
  type AudioLink,
  type PipeWireObject,
  type PortPair,
} from '../../src/platform/linux/pipewire/audio-graph.ts';
import {
  AudioJournal,
  type JournalPlace,
} from '../../src/platform/linux/pipewire/audio-journal.ts';
import { link, node, type NodeOptions, sink, stereoPorts } from './pipewire.ts';

const BOOT_ID = 'sys/kernel/random/boot_id';

/** A folder for journals and a pretended `/proc`. */
export class PretendComputer {
  readonly #root = mkdtempSync(join(tmpdir(), 'audio-journal-test-'));
  readonly folder = join(this.#root, 'state');
  readonly procFolder = join(this.#root, 'proc');

  constructor() {
    mkdirSync(join(this.procFolder, 'sys/kernel/random'), { recursive: true });
    this.restart('boot-1');
  }

  place(pid: number): JournalPlace {
    return { folder: this.folder, procFolder: this.procFolder, pid };
  }

  restart(bootId: string): void {
    writeFileSync(join(this.procFolder, BOOT_ID), `${bootId}\n`);
  }

  startProcess(pid: number, startTime: number, state = 'S'): void {
    mkdirSync(join(this.procFolder, String(pid)), { recursive: true });
    const between = Array.from({ length: 18 }, () => '0').join(' ');
    const status = `${pid} (bun) S (x) ${state} ${between} ${startTime} 0 0\n`;
    writeFileSync(join(this.procFolder, String(pid), 'stat'), status);
  }

  endProcess(pid: number): void {
    rmSync(join(this.procFolder, String(pid)), { recursive: true });
  }

  remove(): void {
    rmSync(this.#root, { recursive: true, force: true });
  }
}

/** A journal in a place that does not exist, so that nothing is ever written. */
export function pretendJournal(): AudioJournal {
  const nowhere = { folder: '/does/not/exist', procFolder: '/does/not/exist', pid: 1 };
  return new AudioJournal(() => {}, nowhere);
}

/** Audio devices, modules and connections that can be changed without touching the real ones. */
export class PretendAudio {
  server: number | undefined = 1;
  readonly changes: string[] = [];
  /** Changes that fail, for example `connect 10:204`. */
  readonly failing = new Set<string>();
  /** `pactl load-module` fails, with or without having created the device. */
  failingLoad: 'before' | 'after' | undefined;
  /** Stops for ever at this change, like a killed process. */
  crashAt: { change: number; when: 'before' | 'after' } | undefined;
  readonly crashed: Promise<void>;
  #reportCrash = () => {};
  #isDead = false;
  #objects: PipeWireObject[] = [];
  #links: AudioLink[] = [];
  #modules: { id: string; argument: string; nodeId: number }[] = [];
  #nextId = 500;

  constructor() {
    this.crashed = new Promise((resolve) => (this.#reportCrash = resolve));
  }

  /** Adds a node with a left and a right port. */
  add(
    nodeId: number,
    name: string,
    options: NodeOptions,
    ports: [left: number, right: number],
    direction: 'in' | 'out',
    /** Ids are used again, serial numbers are not. */
    serialOffset = 0,
  ): void {
    const added = [node(nodeId, name, options), ...stereoPorts(ports, nodeId, direction)];
    for (const { info } of added) {
      const serial = Number(info?.props?.['object.serial']) + serialOffset;
      Object.assign(info?.props ?? {}, { 'object.serial': serial });
    }
    this.#objects.push(...added);
  }

  removeNode(id: number): void {
    this.#objects = this.#objects.filter(
      (object) => object.id !== id && object.info?.props?.['node.id'] !== id,
    );
    this.#links = this.#links.filter(({ fromNode, toNode }) => fromNode !== id && toNode !== id);
  }

  link(...pairs: PortPair[]): void {
    for (const ports of pairs) {
      const [fromNode = -1, toNode = -1] = ports.map((port) => this.#nodeOf(port));
      this.#links.push({ fromNode, toNode, ports });
    }
  }

  unlink(...pairs: PortPair[]): void {
    const keys = new Set(pairs.map(String));
    this.#links = this.#links.filter(({ ports }) => !keys.has(String(ports)));
  }

  /** Like `pactl load-module`. */
  addNullSink(argument: string, moduleId?: string): string {
    const name = /sink_name=(\S+)/.exec(argument)?.[1] ?? '';
    const [nodeId, left, right, monitorLeft, monitorRight] = Array.from(
      { length: 5 },
      () => this.#nextId++,
    ) as [number, number, number, number, number];
    const id = moduleId ?? String(nodeId);
    const device = sink(nodeId, name);
    Object.assign(device.info?.props ?? {}, { 'pulse.module.id': Number(id) });
    this.#objects.push(
      device,
      ...stereoPorts([left, right], nodeId, 'in'),
      ...stereoPorts([monitorLeft, monitorRight], nodeId, 'out'),
    );
    this.#modules.push({ id, argument, nodeId });
    return id;
  }

  removeModule(id: string): void {
    const module = this.#modules.find((entry) => entry.id === id);
    if (!module) {
      throw new Error('No such entity');
    }
    this.#modules = this.#modules.filter((entry) => entry !== module);
    this.removeNode(module.nodeId);
  }

  /** Everything that matters to the user, to compare it. */
  state() {
    return {
      modules: this.#modules.map(({ argument }) => argument).toSorted(),
      links: this.#links.map(({ ports }) => ports.join(':')).toSorted(),
    };
  }

  readonly readGraph = async (): Promise<AudioGraph> => {
    await this.#stopIfDead();
    const core = { type: 'PipeWire:Interface:Core', info: { cookie: this.server } };
    const links = this.#links.map(({ fromNode, toNode, ports }) =>
      link(fromNode, toNode, ports[0], ports[1]),
    );
    return new AudioGraph([
      ...(this.server === undefined ? [] : [core as PipeWireObject]),
      ...this.#objects,
      ...links,
    ]);
  };

  /** Nothing has to settle here. */
  readonly sleep = async (): Promise<void> => {};

  readonly pactl = async (...args: string[]): Promise<string> => {
    await this.#stopIfDead();
    const [command, value = ''] = args;
    if (command === 'load-module') {
      const argument = args.slice(2).join(' ');
      return this.#change(`load ${argument}`, () => {
        if (this.failingLoad === 'before') {
          throw new Error('load failed');
        }
        const id = this.addNullSink(argument);
        if (this.failingLoad === 'after') {
          throw new Error('load failed');
        }
        return `${id}\n`;
      });
    }
    if (command === 'unload-module') {
      return this.#change(`unload ${value}`, () => (this.removeModule(value), ''));
    }
    if (command !== 'list') {
      return 'default';
    }
    const other = '1\tlibpipewire-module-rt\t{\n            nice.level    = -11\n        }\t\n';
    return (
      other + this.#modules.map((m) => `${m.id}\tmodule-null-sink\t${m.argument}\t\n`).join('')
    );
  };

  readonly connect = (pair: PortPair): Promise<void> =>
    this.#change(`connect ${pair.join(':')}`, () => this.link(pair));

  readonly disconnect = (pair: PortPair): Promise<void> =>
    this.#change(`disconnect ${pair.join(':')}`, () => this.unlink(pair));

  async #change<T>(description: string, make: () => T): Promise<T> {
    await this.#stopIfDead();
    this.changes.push(description);
    const crash = this.crashAt?.change === this.changes.length ? this.crashAt.when : undefined;
    if (crash === 'before') {
      await this.#die();
    }
    if (this.failing.has(description)) {
      throw new Error(`${description} failed`);
    }
    const result = make();
    if (crash === 'after') {
      await this.#die();
    }
    return result;
  }

  #die(): Promise<never> {
    this.#isDead = true;
    this.#reportCrash();
    return new Promise(() => {});
  }

  #stopIfDead(): Promise<unknown> {
    return this.#isDead ? new Promise(() => {}) : Promise.resolve();
  }

  /** The audio system lives on after the process was killed. */
  revive(): void {
    this.#isDead = false;
    this.crashAt = undefined;
    this.changes.length = 0;
  }

  #nodeOf(port: number): number {
    const object = this.#objects.find(
      ({ id, type }) => id === port && type?.endsWith(':Port') === true,
    );
    return Number(object?.info?.props?.['node.id'] ?? -1);
  }
}

export function pretendLeftoverSystem(
  audio: PretendAudio,
  computer: PretendComputer,
): LeftoverSystem {
  return {
    place: computer.place(0),
    readGraph: audio.readGraph,
    pactl: audio.pactl,
    sleep: audio.sleep,
    connect: audio.connect,
    disconnect: audio.disconnect,
    assertNoOtherBridge: async () => {},
    withLock: (work) => work(),
  };
}
