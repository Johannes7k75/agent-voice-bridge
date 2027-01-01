// Linux only: needs PipeWire.
import { z } from 'zod';
import { t } from '../../../i18n.ts';
import { runProgram } from '../../../shared/programs.ts';
import { fittingItems } from '../../../shared/schemas.ts';

const propertiesSchema = z.record(z.string(), z.unknown());

/** One entry of `pw-dump`. Only the parts used here. */
const pipeWireObjectSchema = z.object({
  id: z.number().optional(),
  type: z.string().optional(),
  info: z
    .object({
      state: z.string().optional(),
      props: propertiesSchema.optional(),
      'output-node-id': z.number().optional(),
      'input-node-id': z.number().optional(),
      'output-port-id': z.number().optional(),
      'input-port-id': z.number().optional(),
      cookie: z.number().optional(),
    })
    .nullish(),
});
/** Other programs can add entries of any kind. One that does not fit must not stop the call. */
const dumpSchema = fittingItems(pipeWireObjectSchema);

export type Properties = Readonly<z.infer<typeof propertiesSchema>>;
export type PipeWireObject = z.infer<typeof pipeWireObjectSchema>;

export interface AudioNode {
  id: number;
  name: string | undefined;
  mediaClass: string | undefined;
  mediaName: string | undefined;
  /** Stays the same for the life of the node, while ids can be reused. */
  serial: unknown;
  running: boolean;
  properties: Properties;
}

export interface AudioPort {
  id: number;
  nodeId: number;
  direction: 'in' | 'out';
  channel: string;
  serial: unknown;
}

export interface AudioLink {
  fromNode: number;
  toNode: number;
  ports: PortPair;
}

/** Output port and input port of one connection. */
export type PortPair = readonly [output: number, input: number];

/** The read-only level meter of pavucontrol. It may listen everywhere. */
const LEVEL_METER = 'PulseAudio Volume Control';

/** A snapshot of all PipeWire nodes, ports and links. */
export class AudioGraph {
  readonly nodes: readonly AudioNode[];
  readonly ports: readonly AudioPort[];
  readonly links: readonly AudioLink[];
  /** Another one after each restart of PipeWire, while ids and serial numbers start over. */
  readonly server: number | undefined;
  readonly #clients: ReadonlyMap<number, Properties>;

  constructor(dump: readonly PipeWireObject[]) {
    this.nodes = ofType(dump, 'Node').map(toNode);
    this.ports = ofType(dump, 'Port').map(toPort);
    this.links = ofType(dump, 'Link').map(toLink);
    this.server = ofType(dump, 'Core')[0]?.info?.cookie;
    this.#clients = new Map(
      ofType(dump, 'Client').map((client) => [client.id ?? -1, client.info?.props ?? {}]),
    );
  }

  node(id: number): AudioNode | undefined {
    return this.nodes.find((node) => node.id === id);
  }

  portsOf(nodeId: number, direction: AudioPort['direction']): AudioPort[] {
    return this.ports.filter((port) => port.nodeId === nodeId && port.direction === direction);
  }

  /** The program behind a node. Some apps name it only on their PipeWire client. */
  programOf(node: AudioNode): unknown {
    const key = 'application.process.binary';
    const client = this.#clients.get(Number(node.properties['client.id']));
    return node.properties[key] || client?.[key];
  }

  /** The application name behind a node. Some apps name it only on their PipeWire client. */
  appNameOf(node: AudioNode): string | undefined {
    const key = 'application.name';
    const client = this.#clients.get(Number(node.properties['client.id']));
    return text(node.properties[key]) || text(client?.[key]);
  }
}

export async function readAudioGraph(timeoutMs?: number): Promise<AudioGraph> {
  return parseAudioGraph(await runProgram('pw-dump', [], timeoutMs));
}

export function parseAudioGraph(dump: string): AudioGraph {
  return new AudioGraph(dumpSchema.parse(JSON.parse(dump)));
}

export function isLevelMeter(node: AudioNode | undefined): boolean {
  return node?.name === LEVEL_METER || isPlasmaMeter(node);
}

/** Sharing programs that pretend to be a playback device. */
const LISTENING_SINKS = /nativecast|capture|screen/i;

/**
 * A program that only records what is linked to it. Ordinary playback devices do not count: a link
 * to one of them means that the app plays somewhere else.
 */
export function isListener(node: AudioNode | undefined): boolean {
  if (isLevelMeter(node)) {
    return false;
  }
  return node?.mediaClass !== 'Audio/Sink' || LISTENING_SINKS.test(String(node.name));
}

/**
 * The meters in the audio settings of KDE Plasma are named after the program that shows them. They
 * only get 25 peak values per second, which cannot carry speech, so this is checked as well.
 */
function isPlasmaMeter(node: AudioNode | undefined): boolean {
  return (
    node?.mediaClass === 'Stream/Input/Audio' &&
    node.mediaName === 'PlasmaPA-VolumeMeter' &&
    node.properties['resample.peaks'] === true &&
    node.properties['node.rate'] === '1/25'
  );
}

/** Returns the only entry and refuses to guess if there are none or several. */
function theOnly<T>(entries: readonly T[], description: string): T {
  const [entry] = entries;
  if (entry === undefined || entries.length !== 1) {
    throw new Error(t('route.ambiguous', { description }));
  }
  return entry;
}

function ofType(dump: readonly PipeWireObject[], type: string): PipeWireObject[] {
  return dump.filter((object) => object.type?.endsWith(`:${type}`));
}

function toNode({ id = -1, info }: PipeWireObject): AudioNode {
  const properties = info?.props ?? {};
  return {
    id,
    name: text(properties['node.name']),
    mediaClass: text(properties['media.class']),
    mediaName: text(properties['media.name']),
    serial: properties['object.serial'],
    running: info?.state === 'running',
    properties,
  };
}

function toPort({ id = -1, info }: PipeWireObject): AudioPort {
  const properties = info?.props ?? {};
  return {
    id,
    nodeId: Number(properties['node.id']),
    direction: properties['port.direction'] === 'in' ? 'in' : 'out',
    channel: String(properties['audio.channel']),
    serial: properties['object.serial'],
  };
}

function toLink({ info }: PipeWireObject): AudioLink {
  return {
    fromNode: info?.['output-node-id'] ?? -1,
    toNode: info?.['input-node-id'] ?? -1,
    ports: [info?.['output-port-id'] ?? -1, info?.['input-port-id'] ?? -1],
  };
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The virtual device of the bridge with this name. There must be exactly one. */
export function bridgeSink(graph: AudioGraph, name: string): number {
  const matches = graph.nodes.filter(
    (node) => node.name === name && node.mediaClass === 'Audio/Sink',
  );
  return theOnly(matches, name).id;
}
