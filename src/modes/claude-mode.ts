import type { BridgeConfig } from '../config/bridge-config.ts';
import type { AudioGraph } from '../pipewire/audio-graph.ts';
import {
  CLAUDE_MICROPHONE_SINK,
  CLAUDE_OUTPUT_SINK,
  claudeStreams,
  findClaudeCall,
  isClaudeRouteIntact,
  planClaudeRoute,
} from '../pipewire/claude-route.ts';
import type { AppCall, RoutePlan } from '../pipewire/route-plan.ts';
import { VirtualSinks } from '../pipewire/virtual-sinks.ts';
import { type CallMode, isSameCall } from './call-mode.ts';

export function createClaudeMode(): CallMode {
  return {
    assistant: 'claude',
    appName: 'Claude',
    findCall: findClaudeCall,
    planRoute: planCurrentCall,
    isRouteIntact: isClaudeRouteIntact,
    devices: new VirtualSinks([
      { name: CLAUDE_OUTPUT_SINK, label: 'Claude_Output' },
      { name: CLAUDE_MICROPHONE_SINK, label: 'Claude_Microphone' },
    ]),
    checkIntervalMs: 250,
    toleratedMisses: 0,
    routeLostHint: 'Prüfe nur Claude in OpenXLR und Nativecast, keine globalen Geräte ändern.',
  };
}

export function assertLinux(): void {
  if (process.platform !== 'linux') {
    throw new Error('Claude-Modus ist für Claude Desktop unter Linux.');
  }
}

/** Claude always uses its own devices, never those of the other assistant. */
export function assertClaudeModePossible({ audio }: BridgeConfig): void {
  if (
    audio.backend !== 'pipewire' ||
    audio.captureDevice !== `${CLAUDE_OUTPUT_SINK}.monitor` ||
    audio.playbackDevice !== CLAUDE_MICROPHONE_SINK
  ) {
    throw new Error('Claude-Modus verlangt die separaten Claude-Geräte.');
  }
}

/** Describes what Claude Desktop is doing right now, without touching or reading any audio. */
export function describeClaudeAudio(graph: AudioGraph): string[] {
  const streams = claudeStreams(graph);
  return [
    `Claude Desktop Audiostreams: ${streams.length}`,
    ...streams.map(
      ({ mediaClass, mediaName, running }) =>
        `${mediaClass} | ${mediaName ?? '–'} | ${running ? 'aktiv' : 'inaktiv'}`,
    ),
    findClaudeCall(graph)
      ? 'Eindeutiger aktiver Claude-Sprachpfad erkannt.'
      : 'Noch kein eindeutiger Sprachpfad. Starte bewusst einen Claude-Sprachanruf; ggf. Claude kurz antworten lassen.',
  ];
}

function planCurrentCall(graph: AudioGraph, call: AppCall): RoutePlan {
  if (!isSameCall(findClaudeCall(graph), call)) {
    throw new Error('Claude-Anruf hat sich geändert.');
  }
  const plan = planClaudeRoute(graph, call);
  if (!plan.originals.length) {
    throw new Error('Ursprünglicher Audiopfad fehlt; sicherer Rückbau nicht möglich.');
  }
  return plan;
}
