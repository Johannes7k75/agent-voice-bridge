// Linux only: needs PipeWire.
import type { Report } from '../reporting/events.ts';
import { displayNameOf, isBridgeCapture, isBridgePlayback } from './app-route.ts';
import { type AudioGraph, isListener } from './audio-graph.ts';
import type { AppSinkPair } from './bridge-sinks.ts';

/**
 * The other programs that hear the call, for example a screen recorder. They are shown, but they
 * do not stop the bridge. Without the app's own streams nobody can tell who else uses the
 * microphone device, so that one is left out then.
 */
export function findListeners(
  graph: AudioGraph,
  sinks: AppSinkPair,
  appNodeIds?: ReadonlySet<number>,
): string[] {
  const idsOf = (name: string) =>
    graph.nodes
      .filter((node) => node.name === name && node.mediaClass === 'Audio/Sink')
      .map((node) => node.id);
  const outputs = new Set(idsOf(sinks.output));
  const microphones = idsOf(sinks.microphone);
  const own = new Set([...outputs, ...microphones, ...(appNodeIds ?? [])]);
  const heard = new Set([
    ...outputs,
    ...graph.links.filter((link) => outputs.has(link.toNode)).map((link) => link.fromNode),
    ...graph.nodes.filter((node) => isBridgePlayback(graph, node)).map((node) => node.id),
    ...(appNodeIds ? microphones : []),
  ]);
  const names = new Set<string>();
  for (const link of graph.links) {
    const listener = graph.node(link.toNode);
    if (
      heard.has(link.fromNode) &&
      !own.has(link.toNode) &&
      isListener(listener) &&
      !isBridgeCapture(graph, listener)
    ) {
      names.add(listener ? displayNameOf(graph, listener) : `PipeWire ${link.toNode}`);
    }
  }
  return [...names].sort();
}

/** Reports the listeners whenever they change. */
export function listenerReporter(report: Report): (names: string[]) => void {
  let reported = '';
  return (names) => {
    const current = names.join('\n');
    if (current !== reported) {
      reported = current;
      report({ type: 'listeners', names });
    }
  };
}
