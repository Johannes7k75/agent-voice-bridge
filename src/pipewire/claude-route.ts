import {
  type AudioGraph,
  type AudioLink,
  type AudioNode,
  isLevelMeter,
  type PortPair,
  theOnly,
} from './audio-graph.ts';
import { type AppCall, createRoutePlan, isFulfilled, type RoutePlan } from './route-plan.ts';
import { BRIDGE_CAPTURE_NODE, BRIDGE_PLAYBACK_NODE } from './stream-names.ts';

/** Claude's voice goes here. */
export const CLAUDE_OUTPUT_SINK = 'claude_bridge_out';
/** Claude's microphone listens to the monitor of this sink. */
export const CLAUDE_MICROPHONE_SINK = 'claude_bridge_in';

const FORBIDDEN_OUTPUT_TARGETS = /nativecast|capture|screen|dot_bridge|claude_bridge/i;
const FORBIDDEN_MICROPHONE_SOURCES = /dot_bridge|claude_bridge|nativecast/i;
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

export function planClaudeRoute(graph: AudioGraph, call: AppCall): RoutePlan {
  const sinks = {
    output: bridgeSink(graph, CLAUDE_OUTPUT_SINK),
    microphone: bridgeSink(graph, CLAUDE_MICROPHONE_SINK),
  };
  const voice = channelPorts(graph, call.outputNode, 'out');
  const microphone = channelPorts(graph, call.inputNode, 'in');
  const voiceSink = channelPorts(graph, sinks.output, 'in');
  const microphoneSink = channelPorts(graph, sinks.microphone, 'out');
  if (voiceSink.isMono || microphoneSink.isMono) {
    throw new Error('Claude-Bridge-Geräte müssen Stereo sein.');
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

export function isClaudeRouteIntact(graph: AudioGraph, call: AppCall, plan: RoutePlan): boolean {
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
    return isFulfilled(planClaudeRoute(graph, call), plan);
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
  throw new Error(`Unbekannte Audiokanäle bei Node ${nodeId} (${found}). Kein Routing geändert.`);
}

function judgeLink(
  graph: AudioGraph,
  call: AppCall,
  sinks: { output: number; microphone: number },
  link: AudioLink,
): 'replace' | 'ignore' {
  const from = graph.node(link.fromNode);
  const to = graph.node(link.toNode);
  const isMeter = isLevelMeter(to);

  if (link.fromNode === call.outputNode) {
    if (isMeter) return 'ignore';
    if (to?.mediaClass !== 'Audio/Sink' || FORBIDDEN_OUTPUT_TARGETS.test(String(to.name))) {
      throw new Error(
        `Claude-Ausgang wird zusätzlich abgegriffen: ${to?.name ?? link.toNode}. Audiofreigabe ausschließen.`,
      );
    }
    return 'replace';
  }
  if (link.toNode === call.inputNode) {
    const isMicrophone = MICROPHONE_CLASS.test(String(from?.mediaClass));
    if (!isMicrophone || FORBIDDEN_MICROPHONE_SOURCES.test(String(from?.name))) {
      throw new Error(`Unerwartete Claude-Mikrofonquelle: ${from?.name ?? link.fromNode}`);
    }
    return 'replace';
  }

  // Only the bridge's own two streams may touch the isolated devices.
  if (link.fromNode === sinks.output && !isMeter && to?.name !== BRIDGE_CAPTURE_NODE) {
    throw new Error('Zusätzlicher Abgriff von Claude_Output.');
  }
  if (link.toNode === sinks.output) throw new Error('Fremdes Audio an Claude_Output.');
  if (link.fromNode === sinks.microphone && !isMeter) {
    throw new Error('Zusätzlicher Abgriff von Claude_Microphone.');
  }
  if (link.toNode === sinks.microphone && from?.name !== BRIDGE_PLAYBACK_NODE) {
    throw new Error('Fremdes Audio an Claude_Microphone.');
  }
  return 'ignore';
}
