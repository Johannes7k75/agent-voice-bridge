import { type AudioGraph, type AudioLink, isLevelMeter, theOnly } from './audio-graph.ts';
import { type AppCall, createRoutePlan, isFulfilled, type RoutePlan } from './route-plan.ts';

/** The app's voice goes here. */
export const CHATGPT_OUTPUT_SINK = 'dot_bridge_out';
/** The app's microphone listens to the monitor of this sink. */
export const CHATGPT_MICROPHONE_SINK = 'dot_bridge_in';

const AUDIO_CAPTURE_NAMES = /nativecast|capture|screen/i;

/** Finds the voice call of the ChatGPT desktop app, or nothing if it is not clearly just one. */
export function findChatGptCall(graph: AudioGraph): AppCall | null {
  const running = graph.nodes.filter(
    (node) => node.running && node.properties['application.process.binary'] === 'ChatGPT',
  );
  const outputs = running.filter(
    (node) => node.mediaClass === 'Stream/Output/Audio' && node.mediaName === 'pipetron Playback',
  );
  const inputs = running.filter(
    (node) =>
      node.mediaClass === 'Stream/Input/Audio' &&
      node.mediaName === 'RecordStream' &&
      node.properties['application.name'] === 'Chromium input',
  );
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
  const current = findChatGptCall(graph);
  if (
    !current ||
    current.outputSerial !== call.outputSerial ||
    current.inputSerial !== call.inputSerial
  ) {
    return false;
  }
  try {
    return isFulfilled(planChatGptRoute(graph, current), plan);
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
