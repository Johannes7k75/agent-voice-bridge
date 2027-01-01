import { AudioGraph, type PipeWireObject } from '../../src/platform/linux/pipewire/audio-graph.ts';

const type = (name: string) => `PipeWire:Interface:${name}`;

export interface NodeOptions {
  /** Any further properties. */
  more?: Record<string, unknown>;
  mediaClass?: string;
  mediaName?: string;
  /** Program behind the stream. */
  binary?: string;
  appName?: string;
  state?: 'running' | 'idle';
  clientId?: number;
  group?: string;
}

export function node(id: number, name: string, options: NodeOptions = {}): PipeWireObject {
  return {
    id,
    type: type('Node'),
    info: {
      state: options.state ?? 'running',
      props: {
        'node.name': name,
        'media.class': options.mediaClass,
        'media.name': options.mediaName,
        'application.process.binary': options.binary,
        'application.name': options.appName,
        'client.id': options.clientId,
        'node.group': options.group,
        'object.serial': 1000 + id,
        ...options.more,
      },
    },
  };
}

/** The meter in the audio settings of KDE Plasma, as pw-dump describes it. */
export function plasmaMeter(id: number, more: Record<string, unknown> = {}): PipeWireObject {
  return node(id, 'System Settings', {
    mediaClass: 'Stream/Input/Audio',
    mediaName: 'PlasmaPA-VolumeMeter',
    more: { 'resample.peaks': true, 'node.rate': '1/25', ...more },
  });
}

export function sink(id: number, name: string): PipeWireObject {
  return node(id, name, { mediaClass: 'Audio/Sink' });
}

export function client(id: number, binary: string): PipeWireObject {
  return { id, type: type('Client'), info: { props: { 'application.process.binary': binary } } };
}

export function port(
  id: number,
  nodeId: number,
  direction: 'in' | 'out',
  channel: string,
): PipeWireObject {
  return {
    id,
    type: type('Port'),
    info: {
      props: {
        'node.id': nodeId,
        'port.direction': direction,
        'audio.channel': channel,
        'object.serial': 2000 + id,
      },
    },
  };
}

/** Left and right port with the given ids. */
export function stereoPorts(
  ids: [left: number, right: number],
  nodeId: number,
  direction: 'in' | 'out',
): PipeWireObject[] {
  return [port(ids[0], nodeId, direction, 'FL'), port(ids[1], nodeId, direction, 'FR')];
}

export function link(
  fromNode: number,
  toNode: number,
  output: number,
  input: number,
): PipeWireObject {
  return {
    type: type('Link'),
    info: {
      'output-node-id': fromNode,
      'input-node-id': toNode,
      'output-port-id': output,
      'input-port-id': input,
    },
  };
}

export function graphOf(...parts: PipeWireObject[][]): AudioGraph {
  return new AudioGraph(parts.flat());
}
