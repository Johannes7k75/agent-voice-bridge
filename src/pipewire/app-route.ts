import { t } from '../i18n.ts';
import {
  type AudioGraph,
  type AudioLink,
  type AudioNode,
  isLevelMeter,
  type PortPair,
  theOnly,
} from './audio-graph.ts';
import { type AppSinkPair, BRIDGE_SINK_NAME } from './bridge-sinks.ts';
import { type RoutePlan, createRoutePlan } from './route-plan.ts';
import { BRIDGE_CAPTURE_NODE, BRIDGE_PLAYBACK_APP, BRIDGE_PLAYBACK_NODE } from './stream-names.ts';

export interface ActiveApp {
  id: string;
  name: string;
  hasOutput: boolean;
  hasInput: boolean;
  running: boolean;
}

const FORBIDDEN_OUTPUT_TARGETS = /nativecast|capture|screen/i;
const FORBIDDEN_MICROPHONE_SOURCES = /nativecast/i;
const MICROPHONE_CLASS = /^Audio\/(Source|Sink)(?:$|\/)/;
const GENERIC_STREAM_LABELS = /^(chromium input|webrtc voiceengine|alsa plug-in.*|pipetron.*)$/i;
const CHROMIUM_LABEL = /^chromium$/i;
const LEVEL_METER_PROGRAMS = new Set(['pavucontrol', 'pavucontrol-qt']);
const BRIDGE_NODE_NAMES = new Set([
  BRIDGE_CAPTURE_NODE,
  BRIDGE_PLAYBACK_NODE,
  'DotVoiceBridgeCapture',
  'DotVoiceBridgePlayback',
]);
const BRIDGE_APP_NAMES = new Set([
  BRIDGE_PLAYBACK_APP,
  'DotVoiceBridgeCapture',
  'DotVoiceBridgePlayback',
  'DotVoiceBridge',
]);

/** Lists all active PipeWire audio apps that can be routed through the bridge. */
export function listActiveApps(graph: AudioGraph): ActiveApp[] {
  const groups = new Map<string, AudioNode[]>();
  for (const node of graph.nodes) {
    if (!isSelectableStream(graph, node)) continue;
    const id = appIdOf(graph, node);
    if (!id) continue;
    const list = groups.get(id) ?? [];
    list.push(node);
    groups.set(id, list);
  }

  const apps: ActiveApp[] = [];
  for (const [id, nodes] of groups) {
    apps.push({
      id,
      name: chooseDisplayName(graph, id, nodes),
      hasOutput: nodes.some((node) => node.mediaClass === 'Stream/Output/Audio'),
      hasInput: nodes.some((node) => node.mediaClass === 'Stream/Input/Audio'),
      running: nodes.some((node) => node.running),
    });
  }

  const nameCounts = new Map<string, number>();
  for (const app of apps) nameCounts.set(app.name, (nameCounts.get(app.name) ?? 0) + 1);
  for (const app of apps) {
    if ((nameCounts.get(app.name) ?? 0) > 1) app.name = `${app.name} (${app.id})`;
  }

  return apps.sort((a, b) => {
    if (a.running !== b.running) return a.running ? -1 : 1;
    const aDuplex = a.hasOutput && a.hasInput;
    const bDuplex = b.hasOutput && b.hasInput;
    if (aDuplex !== bDuplex) return aDuplex ? -1 : 1;
    const byName = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    if (byName !== 0) return byName;
    return a.id.localeCompare(b.id);
  });
}

/** Returns selectable streams belonging to `appId`, deduplicating pipetron mirrors. */
export function appStreams(graph: AudioGraph, appId: string): AudioNode[] {
  const selectable = graph.nodes.filter((node) => isSelectableStream(graph, node));
  let matched = selectable.filter((node) => appIdOf(graph, node) === appId);
  if (!matched.length) {
    const needle = appId.toLowerCase();
    matched = selectable.filter((node) => {
      const id = appIdOf(graph, node)?.toLowerCase();
      const name = graph.appNameOf(node)?.toLowerCase();
      return id === needle || name === needle;
    });
  }

  const mirroredIds = new Set<number>();
  for (const node of matched) {
    if (node.mediaClass !== 'Stream/Output/Audio' || node.mediaName !== 'pipetron Playback') {
      continue;
    }
    const group = node.properties['node.group'];
    const originalId = typeof group === 'string' ? /-(\d+)$/.exec(group)?.[1] : undefined;
    if (originalId !== undefined) mirroredIds.add(Number(originalId));
  }
  return matched.filter(
    (node) => !(node.mediaClass === 'Stream/Output/Audio' && mirroredIds.has(node.id)),
  );
}

/** Returns matched streams that have a stable serial and at least one port in their direction. */
export function routableAppStreams(graph: AudioGraph, appId: string): AudioNode[] {
  return appStreams(graph, appId).filter((node) => {
    if (node.serial == null) return false;
    const direction = node.mediaClass === 'Stream/Output/Audio' ? 'out' : 'in';
    return graph.portsOf(node.id, direction).length > 0;
  });
}

/** Plans connections routing the given app streams to and from the bridge virtual sinks. */
export function planAppRoute(
  graph: AudioGraph,
  streams: readonly AudioNode[],
  sinks: AppSinkPair,
  appName: string,
  allowedAppNodeIds?: ReadonlySet<number>,
): RoutePlan {
  const outputSinkId = bridgeSink(graph, sinks.output);
  const micSinkId = bridgeSink(graph, sinks.microphone);
  const voiceSink = stereoSinkPorts(graph, outputSinkId, 'in');
  const micSink = stereoSinkPorts(graph, micSinkId, 'out');

  const desired: PortPair[] = [];
  const targetOutputs = new Set<number>();
  const targetInputs = new Set<number>();

  for (const stream of streams) {
    if (stream.mediaClass === 'Stream/Output/Audio') {
      const voice = channelPorts(graph, stream.id, 'out');
      desired.push([voice.left, voiceSink.left], [voice.right, voiceSink.right]);
      targetOutputs.add(stream.id);
    } else if (stream.mediaClass === 'Stream/Input/Audio') {
      const microphone = channelPorts(graph, stream.id, 'in');
      desired.push([micSink.left, microphone.left]);
      if (!microphone.isMono) desired.push([micSink.right, microphone.right]);
      targetInputs.add(stream.id);
    }
  }

  const allowedOutputs = new Set<number>([...targetOutputs, ...(allowedAppNodeIds ?? [])]);
  const allowedInputs = new Set<number>([...targetInputs, ...(allowedAppNodeIds ?? [])]);

  return createRoutePlan(graph, desired, (link) =>
    judgeAppLink(graph, link, {
      appName,
      sinks,
      outputSinkId,
      micSinkId,
      targetOutputs,
      targetInputs,
      allowedOutputs,
      allowedInputs,
    }),
  );
}

/** Verifies that neither bridge virtual sink has unexpected taps or unrelated audio sources. */
export function assertBridgeSinksIsolated(
  graph: AudioGraph,
  sinks: AppSinkPair,
  allowedOutputIds: ReadonlySet<number>,
  allowedInputIds: ReadonlySet<number>,
): void {
  const outputSinkId = bridgeSink(graph, sinks.output);
  const micSinkId = bridgeSink(graph, sinks.microphone);
  for (const link of graph.links) {
    assertSinkLinkAllowed(graph, link, {
      sinks,
      outputSinkId,
      micSinkId,
      allowedOutputs: allowedOutputIds,
      allowedInputs: allowedInputIds,
    });
  }
}

function isSelectableStream(graph: AudioGraph, node: AudioNode): boolean {
  if (node.mediaClass !== 'Stream/Output/Audio' && node.mediaClass !== 'Stream/Input/Audio') {
    return false;
  }
  if (isLevelMeter(node)) return false;
  const program = programString(graph, node);
  if (program && LEVEL_METER_PROGRAMS.has(program.toLowerCase())) return false;
  if (node.name && BRIDGE_NODE_NAMES.has(node.name)) return false;
  const appName = graph.appNameOf(node);
  if (appName && BRIDGE_APP_NAMES.has(appName)) return false;
  return true;
}

function appIdOf(graph: AudioGraph, node: AudioNode): string | undefined {
  return programString(graph, node) || graph.appNameOf(node)?.trim() || node.name?.trim();
}

function programString(graph: AudioGraph, node: AudioNode): string | undefined {
  const value = graph.programOf(node);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function chooseDisplayName(graph: AudioGraph, id: string, nodes: readonly AudioNode[]): string {
  const allowChromium = /chrom/i.test(id);
  for (const node of nodes) {
    const candidate = graph.appNameOf(node)?.trim();
    if (!candidate) continue;
    if (GENERIC_STREAM_LABELS.test(candidate)) continue;
    if (!allowChromium && CHROMIUM_LABEL.test(candidate)) continue;
    return candidate;
  }
  return id;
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
  isMono: boolean;
}

function stereoSinkPorts(graph: AudioGraph, nodeId: number, direction: 'in' | 'out'): ChannelPorts {
  const ports = graph.portsOf(nodeId, direction);
  const byChannel = new Map(ports.map((port) => [port.channel, port.id]));
  const left = byChannel.get('FL');
  const right = byChannel.get('FR');
  if (left === undefined || right === undefined) {
    throw new Error(t`Bridge audio devices must be stereo.`);
  }
  return { left, right, isMono: false };
}

function channelPorts(graph: AudioGraph, nodeId: number, direction: 'in' | 'out'): ChannelPorts {
  const ports = graph.portsOf(nodeId, direction);
  const byChannel = new Map(ports.map((port) => [port.channel, port.id]));
  const left = byChannel.get('FL');
  const right = byChannel.get('FR');
  if (left !== undefined && right !== undefined) return { left, right, isMono: false };
  const [first, second] = ports;
  if (ports.length === 1 && first) return { left: first.id, right: first.id, isMono: true };
  if (ports.length === 2 && first && second) {
    return { left: first.id, right: second.id, isMono: false };
  }
  const found = [...byChannel.keys()].join(',');
  throw new Error(t`Unknown audio channels on node ${nodeId} (${found}). No routing was changed.`);
}

interface SinkIsolation {
  sinks: AppSinkPair;
  outputSinkId: number;
  micSinkId: number;
  allowedOutputs: ReadonlySet<number>;
  allowedInputs: ReadonlySet<number>;
}

interface LinkJudgmentContext extends SinkIsolation {
  appName: string;
  targetOutputs: ReadonlySet<number>;
  targetInputs: ReadonlySet<number>;
}

function judgeAppLink(
  graph: AudioGraph,
  link: AudioLink,
  context: LinkJudgmentContext,
): 'replace' | 'ignore' {
  const from = graph.node(link.fromNode);
  const to = graph.node(link.toNode);
  const isMeter = isLevelMeter(to);

  if (context.targetOutputs.has(link.fromNode)) {
    if (isMeter) return 'ignore';
    if (
      to?.mediaClass !== 'Audio/Sink' ||
      (to.id !== context.outputSinkId && isForbidden(to, FORBIDDEN_OUTPUT_TARGETS))
    ) {
      throw new Error(
        t`${context.appName} output has an additional tap: ${to?.name ?? link.toNode}. Exclude it from audio sharing.`,
      );
    }
    return 'replace';
  }
  if (context.targetInputs.has(link.toNode)) {
    const isMicrophone = MICROPHONE_CLASS.test(String(from?.mediaClass));
    if (
      !isMicrophone ||
      (from?.id !== context.micSinkId && isForbidden(from, FORBIDDEN_MICROPHONE_SOURCES))
    ) {
      throw new Error(
        t`Unexpected ${context.appName} microphone source: ${from?.name ?? link.fromNode}`,
      );
    }
    return 'replace';
  }

  assertSinkLinkAllowed(graph, link, context);
  return 'ignore';
}

/** Devices of another call count too, whichever app they belong to. */
function isForbidden(node: AudioNode | undefined, names: RegExp): boolean {
  const name = String(node?.name);
  return names.test(name) || BRIDGE_SINK_NAME.test(name);
}

function assertSinkLinkAllowed(
  graph: AudioGraph,
  link: AudioLink,
  { sinks, outputSinkId, micSinkId, allowedOutputs, allowedInputs }: SinkIsolation,
): void {
  const from = graph.node(link.fromNode);
  const to = graph.node(link.toNode);
  const isMeter = isLevelMeter(to);

  if (link.fromNode === outputSinkId && !isMeter && !isBridgeCapture(graph, to)) {
    throw new Error(t`Additional tap on ${sinks.output}.`);
  }
  if (link.toNode === outputSinkId && !allowedOutputs.has(link.fromNode)) {
    throw new Error(t`Unrelated audio routed to ${sinks.output}.`);
  }
  if (link.fromNode === micSinkId && !isMeter && !allowedInputs.has(link.toNode)) {
    throw new Error(t`Additional tap on ${sinks.microphone}.`);
  }
  if (link.toNode === micSinkId && !isBridgePlayback(graph, from)) {
    throw new Error(t`Unrelated audio routed to ${sinks.microphone}.`);
  }
}

function isBridgeCapture(graph: AudioGraph, node: AudioNode | undefined): boolean {
  if (!node) return false;
  return (
    node.name === BRIDGE_CAPTURE_NODE ||
    node.name === 'DotVoiceBridgeCapture' ||
    graph.appNameOf(node) === 'DotVoiceBridgeCapture'
  );
}

function isBridgePlayback(graph: AudioGraph, node: AudioNode | undefined): boolean {
  if (!node) return false;
  return (
    node.name === BRIDGE_PLAYBACK_NODE ||
    node.name === 'DotVoiceBridgePlayback' ||
    graph.appNameOf(node) === 'DotVoiceBridgePlayback'
  );
}
