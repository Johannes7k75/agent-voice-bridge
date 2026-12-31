// Linux only: needs PipeWire.
import type { BridgeConfig } from '../config/bridge-config.ts';
import { t } from '../i18n.ts';
import type { AudioGraph } from '../pipewire/audio-graph.ts';
import {
  type AppSinkPair,
  areNamedAfterApp,
  sinkDefinitions,
  sinksFor,
} from '../pipewire/bridge-sinks.ts';
import {
  claudeStreams,
  findClaudeCall,
  isClaudeRouteIntact,
  planClaudeRoute,
} from '../pipewire/claude-route.ts';
import type { AppCall, RoutePlan } from '../pipewire/route-plan.ts';
import { VirtualSinks } from '../pipewire/virtual-sinks.ts';
import { type CallMode, isSameCall } from './call-mode.ts';

export function createClaudeMode(sinks: AppSinkPair, profileId?: string): CallMode {
  return {
    assistant: 'claude',
    ...(profileId ? { profileId } : {}),
    appName: 'Claude',
    findCall: findClaudeCall,
    planRoute: (graph, call) => planCurrentCall(graph, call, sinks),
    isRouteIntact: (graph, call, plan) => isClaudeRouteIntact(graph, call, plan, sinks),
    sinks,
    devices: new VirtualSinks(sinkDefinitions(sinks)),
    checkIntervalMs: 250,
    toleratedMisses: 0,
    routeLostHint: t('mode.claude.routeLostHint'),
  };
}

export function assertLinux(): void {
  if (process.platform !== 'linux') {
    throw new Error(t('mode.claude.notSupported'));
  }
}

/** Claude always uses its own devices, never those of the other assistant. */
export function assertClaudeModePossible({ audio }: BridgeConfig): AppSinkPair {
  if (audio.backend !== 'pipewire' || !areNamedAfterApp(audio)) {
    throw new Error(t('mode.claude.ownDevicesNeeded'));
  }
  return sinksFor(audio, 'claude');
}

/** Describes what Claude Desktop is doing right now, without touching or reading any audio. */
export function describeClaudeAudio(graph: AudioGraph): string[] {
  const streams = claudeStreams(graph);
  return [
    t('mode.claude.streams', { count: streams.length }),
    ...streams.map(
      ({ mediaClass, mediaName, running }) =>
        `${mediaClass} | ${mediaName ?? '–'} | ${running ? t('mode.claude.active') : t('mode.claude.inactive')}`,
    ),
    findClaudeCall(graph) ? t('mode.claude.routeFound') : t('mode.claude.noRouteYet'),
  ];
}

function planCurrentCall(graph: AudioGraph, call: AppCall, sinks: AppSinkPair): RoutePlan {
  if (!isSameCall(findClaudeCall(graph), call)) {
    throw new Error(t('mode.claude.callChanged'));
  }
  const plan = planClaudeRoute(graph, call, sinks);
  if (!plan.originals.length) {
    throw new Error(t('mode.claude.originalRouteMissing'));
  }
  return plan;
}
