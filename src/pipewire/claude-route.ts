import { t } from '../i18n.ts';
import {
  type AudioGraph,
  type AudioLink,
  type AudioNode,
  isLevelMeter,
  type PortPair,
  theOnly,
} from './audio-graph.ts';
import type { AppSinkPair } from './bridge-sinks.ts';
import { type AppCall, createRoutePlan, isFulfilled, type RoutePlan } from './route-plan.ts';
import { BRIDGE_CAPTURE_NODE, BRIDGE_PLAYBACK_NODE } from './stream-names.ts';

const FORBIDDEN_OUTPUT_TARGETS = /nativecast|capture|screen|_bridge_(?:in|out)/i;
const FORBIDDEN_MICROPHONE_SOURCES = /nativecast|_bridge_(?:in|out)/i;
const MICROPHONE_CLASS = /^Audio\/(Source|Sink)(?:$|\/)/;

/** Audio streams of the Claude desktop app only, never of a browser. */
export function claudeStreams(graph: AudioGraph): AudioNode[] {
  return graph.nodes.filter(
    (node) =>
      (node.mediaClass === 'Stream/Output/Audio' || node.mediaClass === 'Stream/Input/Audio') &&
      graph.programOf(node) === 'claude-desktop',
  );
}

/** Finds Claude's voice call, or nothing if it is not clearly just one. */
export function findClaudeCall(graph: AudioGraph): AppCall | null {
  const running = claudeStreams(graph).filter((node) => node.running);
  const output = running.find(
    (node) => node.mediaClass === 'Stream/Output/Audio' && node.mediaName === 'Playback',
  );
  const input = running.find(
    (node) => node.mediaClass === 'Stream/Input/Audio' && node.mediaName === 'RecordStream',
  );
  if (running.length !== 2 || !output || !input) return null;
  if (output.serial == null || input.serial == null) return null;
  return {
    outputNode: output.id,
    inputNode: input.id,
    outputSerial: output.serial,
    inputSerial: input.serial,
  };
}

export function planClaudeRoute(graph: AudioGraph, call: AppCall, names: AppSinkPair): RoutePlan {
  const sinks = {
    names,
    output: bridgeSink(graph, names.output),
    microphone: bridgeSink(graph, names.microphone),
  };
  const voice = channelPorts(graph, call.outputNode, 'out');
  const microphone = channelPorts(graph, call.inputNode, 'in');
  const voiceSink = channelPorts(graph, sinks.output, 'in');
  const microphoneSink = channelPorts(graph, sinks.microphone, 'out');
  if (voiceSink.isMono || microphoneSink.isMono) {
    throw new Error(t`Claude bridge devices must be stereo.`);
  }

  const desired: PortPair[] = [
    [voice.left, voiceSink.left],
    [voice.right, voiceSink.right],
    [microphoneSink.left, microphone.left],
  ];
  // Chromium sometimes opens a mono microphone; the left side is enough for speech.
  if (!microphone.isMono) desired.push([microphoneSink.right, microphone.right]);
  return createRoutePlan(graph, desired, (link) => judgeLink(graph, call, sinks, link));
}

export function isClaudeRouteIntact(
  graph: AudioGraph,
  call: AppCall,
  plan: RoutePlan,
  names: AppSinkPair,
): boolean {
  const streams = claudeStreams(graph);
  // Claude's output may go idle during silence, but its microphone must stay active.
  const output = streams.find(
    (node) =>
      node.id === call.outputNode &&
      node.serial === call.outputSerial &&
      node.mediaClass === 'Stream/Output/Audio',
  );
  const input = streams.find(
    (node) =>
      node.id === call.inputNode &&
      node.serial === call.inputSerial &&
      node.mediaClass === 'Stream/Input/Audio' &&
      node.running,
  );
  const others = streams.filter((node) => node.running && node !== output && node !== input);
  if (!output || !input || others.length) return false;
  try {
    return isFulfilled(planClaudeRoute(graph, call, names), plan);
  } catch {
    return false; // Ambiguous or tapped: not the route we set up.
  }
}

function bridgeSink(graph: AudioGraph, name: string): number {
  const matches = graph.nodes.filter(
    (node) => node.name === name && node.mediaClass === 'Audio/Sink',
  );
  return theOnly(matches, name).id;
}

interface ChannelPorts {
  left: number;
  right: number;
  /** Left and right are the same port. */
  isMono: boolean;
}

function channelPorts(graph: AudioGraph, nodeId: number, direction: 'in' | 'out'): ChannelPorts {
  const ports = graph.portsOf(nodeId, direction);
  const byChannel = new Map(ports.map((port) => [port.channel, port.id]));
  const left = byChannel.get('FL');
  const right = byChannel.get('FR');
  const mono = byChannel.get('MONO');
  if (ports.length === 2 && left !== undefined && right !== undefined) {
    return { left, right, isMono: false };
  }
  if (ports.length === 1 && mono !== undefined) return { left: mono, right: mono, isMono: true };
  const found = [...byChannel.keys()].join(',');
  throw new Error(t`Unknown audio channels on node ${nodeId} (${found}). No routing was changed.`);
}

function judgeLink(
  graph: AudioGraph,
  call: AppCall,
  sinks: { names: AppSinkPair; output: number; microphone: number },
  link: AudioLink,
): 'replace' | 'ignore' {
  const from = graph.node(link.fromNode);
  const to = graph.node(link.toNode);
  const isMeter = isLevelMeter(to);

  if (link.fromNode === call.outputNode) {
    if (isMeter) return 'ignore';
    if (
      to?.mediaClass !== 'Audio/Sink' ||
      to.id === sinks.output ||
      FORBIDDEN_OUTPUT_TARGETS.test(String(to.name))
    ) {
      throw new Error(
        t`Claude output has an additional tap: ${to?.name ?? link.toNode}. Exclude it from audio sharing.`,
      );
    }
    return 'replace';
  }
  if (link.toNode === call.inputNode) {
    const isMicrophone = MICROPHONE_CLASS.test(String(from?.mediaClass));
    if (
      !isMicrophone ||
      from?.id === sinks.microphone ||
      FORBIDDEN_MICROPHONE_SOURCES.test(String(from?.name))
    ) {
      throw new Error(t`Unexpected Claude microphone source: ${from?.name ?? link.fromNode}`);
    }
    return 'replace';
  }

  // Only the bridge's own two streams may touch the isolated devices.
  if (link.fromNode === sinks.output && !isMeter && to?.name !== BRIDGE_CAPTURE_NODE) {
    throw new Error(t`Additional tap on ${sinks.names.output}.`);
  }
  if (link.toNode === sinks.output)
    throw new Error(t`Unrelated audio routed to ${sinks.names.output}.`);
  if (link.fromNode === sinks.microphone && !isMeter) {
    throw new Error(t`Additional tap on ${sinks.names.microphone}.`);
  }
  if (link.toNode === sinks.microphone && from?.name !== BRIDGE_PLAYBACK_NODE) {
    throw new Error(t`Unrelated audio routed to ${sinks.names.microphone}.`);
  }
  return 'ignore';
}
