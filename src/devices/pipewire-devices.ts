import type { AudioConfig } from '../config/bridge-config.ts';
import { t } from '../i18n.ts';
import { type AudioGraph, isLevelMeter, readAudioGraph } from '../pipewire/audio-graph.ts';
import {
  BRIDGE_CAPTURE_NODE,
  BRIDGE_PLAYBACK_APP,
  BRIDGE_PLAYBACK_NODE,
} from '../pipewire/stream-names.ts';
import type { AudioDevices, FailureHandler } from './audio-devices.ts';
import { AudioProcesses } from './audio-processes.ts';
import { guardRoute } from './route-guard.ts';

const FORMAT = ['--raw', '--rate=48000', '--channels=2', '--format=s16', '--latency=40ms'];

const CHECK_TIMEOUT_MS = 2000;

const MESSAGES = {
  unconfirmed: t`The direct PipeWire connection could not be verified.`,
  changed: t`PipeWire routing was redirected or tapped; bridge stopped.`,
  uncheckable: t`PipeWire routing cannot be verified; bridge stopped.`,
};

export function openPipeWireDevices(config: AudioConfig, onFailure: FailureHandler): AudioDevices {
  const processes = new AudioProcesses(onFailure);
  const captureSink = config.captureDevice.replace(/\.monitor$/, '');
  const capture = processes.startCapture('pw-cat', [
    ...FORMAT,
    '--record',
    '--target',
    captureSink,
    '--properties',
    streamProperties(BRIDGE_CAPTURE_NODE, { 'stream.capture.sink': true }),
    '-',
  ]);
  const playback = processes.startPlayback('pw-cat', [
    ...FORMAT,
    '--playback',
    '--target',
    config.playbackDevice,
    '--properties',
    playbackProperties(),
    '-',
  ]);
  return {
    capture: capture.stdout,
    playback: playback.stdin,
    ready: guardRoute(processes, {
      isCorrect: async () =>
        areBridgeLinksCorrect(
          await readAudioGraph(CHECK_TIMEOUT_MS),
          captureSink,
          config.playbackDevice,
        ),
      messages: MESSAGES,
    }),
    close: () => processes.close(),
  };
}

/** The streams stay where they were put instead of moving to another device. */
function streamProperties(nodeName: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    'node.name': nodeName,
    'node.dont-reconnect': true,
    'node.dont-move': true,
    ...extra,
  });
}

export function playbackProperties(): string {
  return streamProperties(BRIDGE_PLAYBACK_NODE, {
    'application.name': BRIDGE_PLAYBACK_APP,
    'node.description': BRIDGE_PLAYBACK_APP,
  });
}

/** Both streams must be connected in stereo to their own device and to nothing else. */
export function areBridgeLinksCorrect(
  graph: AudioGraph,
  captureSink: string,
  playbackSink: string,
): boolean {
  const nodeOf = (id: number) => graph.node(id);
  const sources = graph.links
    .filter((link) => nodeOf(link.toNode)?.name === BRIDGE_CAPTURE_NODE)
    .map((link) => nodeOf(link.fromNode));
  const targets = graph.links
    .filter((link) => nodeOf(link.fromNode)?.name === BRIDGE_PLAYBACK_NODE)
    .map((link) => nodeOf(link.toNode));
  return (
    sources.length >= 2 &&
    sources.every((node) => node?.name === captureSink) &&
    targets.filter((node) => node?.name === playbackSink).length >= 2 &&
    targets.every((node) => node?.name === playbackSink || isLevelMeter(node))
  );
}
