import {
  type AudioGraph,
  type AudioLink,
  type AudioNode,
  isLevelMeter,
  theOnly,
} from './audio-graph.ts';
import { type AppCall, createRoutePlan, isFulfilled, type RoutePlan } from './route-plan.ts';

/** The app's voice goes here. */
export const CHATGPT_OUTPUT_SINK = 'dot_bridge_out';
/** The app's microphone listens to the monitor of this sink. */
export const CHATGPT_MICROPHONE_SINK = 'dot_bridge_in';

const AUDIO_CAPTURE_NAMES = /nativecast|capture|screen/i;

/** Finds the voice call of the ChatGPT desktop app, or nothing if it is not clearly just one. */
export function findChatGptCall(graph: AudioGraph): AppCall | null {
  const outputs = playingOutputs(graph);
  const inputs = microphoneStreams(graph);
  const [output] = outputs;
  const [input] = inputs;
  if (!output || !input || outputs.length !== 1 || inputs.length !== 1) return null;
  return {
    outputNode: output.id,
    inputNode: input.id,
    outputSerial: output.serial,
    inputSerial: input.serial,
  };
}

/** Why no call is found although the app is making a sound, or nothing if it is silent. */
export function explainMissingChatGptCall(graph: AudioGraph): string | null {
  const outputs = playingOutputs(graph).length;
  const inputs = microphoneStreams(graph).length;
  if (!inputs && outputs) {
    return 'ChatGPT spielt Ton ab, nutzt aber kein Mikrofon. Läuft der Sprachanruf, und ist das Mikrofon dort an?';
  }
  if (inputs && !outputs) {
    return 'ChatGPT nutzt das Mikrofon, spielt aber keinen Ton ab. Lass es kurz antworten.';
  }
  if (outputs > 1 || inputs > 1) {
    return 'ChatGPT nutzt mehrere Audiospuren zugleich. Beende andere Wiedergaben oder Aufnahmen in ChatGPT.';
  }
  return null;
}

/**
 * pipetron plays a renamed copy of each stream of the app and keeps the copy running while the
 * original pauses. Copies of paused streams do not count.
 */
function playingOutputs(graph: AudioGraph): AudioNode[] {
  return pipetronOutputs(graph).filter((node) => {
    const originalId = /^ChatGPT-(\d+)$/.exec(String(node.properties['node.group']))?.[1];
    return originalId === undefined || graph.node(Number(originalId))?.running !== false;
  });
}

function pipetronOutputs(graph: AudioGraph): AudioNode[] {
  return runningStreams(graph, 'Stream/Output/Audio').filter(
    (node) => node.mediaName === 'pipetron Playback',
  );
}

function microphoneStreams(graph: AudioGraph): AudioNode[] {
  return runningStreams(graph, 'Stream/Input/Audio').filter(
    (node) =>
      node.mediaName === 'RecordStream' && node.properties['application.name'] === 'Chromium input',
  );
}

function runningStreams(graph: AudioGraph, mediaClass: string): AudioNode[] {
  return graph.nodes.filter(
    (node) =>
      node.running &&
      node.mediaClass === mediaClass &&
      node.properties['application.process.binary'] === 'ChatGPT',
  );
}

export function planChatGptRoute(graph: AudioGraph, call: AppCall): RoutePlan {
  const sink = (name: string) =>
    theOnly(
      graph.nodes.filter((node) => node.name === name),
      name,
    ).id;
  const port = (nodeId: number, direction: 'in' | 'out', channel: string) =>
    theOnly(
      graph.portsOf(nodeId, direction).filter((candidate) => candidate.channel === channel),
      `${nodeId} ${direction} ${channel}`,
    ).id;

  const microphone = sink(CHATGPT_MICROPHONE_SINK);
  const output = sink(CHATGPT_OUTPUT_SINK);
  const desired = ['FL', 'FR'].flatMap((channel) => [
    [port(call.outputNode, 'out', channel), port(output, 'in', channel)] as const,
    [port(microphone, 'out', channel), port(call.inputNode, 'in', channel)] as const,
  ]);
  return createRoutePlan(graph, desired, (link) => judgeLink(graph, call, link));
}

export function isChatGptRouteIntact(graph: AudioGraph, call: AppCall, plan: RoutePlan): boolean {
  // Other sounds of the app may come and go: they are not connected with the bridge.
  const output = pipetronOutputs(graph).find((node) => node.id === call.outputNode);
  const inputs = microphoneStreams(graph);
  if (
    output?.serial !== call.outputSerial ||
    inputs.length !== 1 ||
    inputs[0]?.id !== call.inputNode ||
    inputs[0].serial !== call.inputSerial
  ) {
    return false;
  }
  try {
    return isFulfilled(planChatGptRoute(graph, call), plan);
  } catch {
    return false; // Ambiguous or tapped: not the route we set up.
  }
}

function judgeLink(graph: AudioGraph, call: AppCall, link: AudioLink): 'replace' | 'ignore' {
  if (link.toNode === call.inputNode) return 'replace';
  if (link.fromNode !== call.outputNode) return 'ignore';
  const target = graph.node(link.toNode);
  if (isLevelMeter(target)) return 'ignore';
  if (target?.mediaClass !== 'Audio/Sink') {
    throw new Error(
      'Zusätzlicher Abgriff des Dot-Ausgangs erkannt. Bildschirm-Audiofreigabe ausschalten.',
    );
  }
  if (AUDIO_CAPTURE_NAMES.test(String(target.name))) {
    throw new Error('Audiofreigabe erkannt. Bitte ausschalten.');
  }
  return 'replace';
}
