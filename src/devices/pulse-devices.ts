import type { AudioConfig } from '../config/bridge-config.ts';
import { t } from '../i18n.ts';
import { runProgram } from '../shared/programs.ts';
import type { AudioDevices, FailureHandler } from './audio-devices.ts';
import { AudioProcesses } from './audio-processes.ts';
import { guardRoute } from './route-guard.ts';

const FORMAT = [
  '--raw',
  '--rate=48000',
  '--channels=2',
  '--format=s16le',
  '--latency-msec=40',
  '--client-name=DotVoiceBridge',
];

const CHECK_TIMEOUT_MS = 2000;

const MESSAGES = {
  unconfirmed: t`Virtual audio routing could not be verified.`,
  changed: t`Audio routing was redirected; bridge stopped for safety.`,
  uncheckable: t`Audio routing can no longer be verified; bridge stopped.`,
};

interface PulseObject {
  index: number;
  name?: string;
  source?: number;
  sink?: number;
  properties?: Record<string, unknown>;
}

/** What to look up for a recording or a playing stream. */
interface StreamKind {
  streams: 'source-outputs' | 'sink-inputs';
  devices: 'sources' | 'sinks';
  deviceOf(stream: PulseObject): number | undefined;
  moveCommand: 'move-source-output' | 'move-sink-input';
}

const RECORDING: StreamKind = {
  streams: 'source-outputs',
  devices: 'sources',
  deviceOf: (stream) => stream.source,
  moveCommand: 'move-source-output',
};
const PLAYING: StreamKind = {
  streams: 'sink-inputs',
  devices: 'sinks',
  deviceOf: (stream) => stream.sink,
  moveCommand: 'move-sink-input',
};

export function openPulseDevices(config: AudioConfig, onFailure: FailureHandler): AudioDevices {
  const processes = new AudioProcesses(onFailure);
  const capture = processes.startCapture('parec', [
    ...FORMAT,
    '--stream-name=DotVoiceBridge-Capture',
    '--property=application.name=DotVoiceBridgeCapture',
    `--device=${config.captureDevice}`,
  ]);
  const playback = processes.startPlayback('pacat', [
    '--playback',
    ...FORMAT,
    '--stream-name=DotVoiceBridge-Playback',
    '--property=application.name=DotVoiceBridgePlayback',
    `--device=${config.playbackDevice}`,
  ]);
  const placements = [
    new StreamPlacement(RECORDING, capture.pid, config.captureDevice),
    new StreamPlacement(PLAYING, playback.pid, config.playbackDevice),
  ];
  return {
    capture: capture.stdout,
    playback: playback.stdin,
    ready: guardRoute(processes, {
      isCorrect: async () => {
        const correct = await Promise.all(placements.map((placement) => placement.isCorrect()));
        return correct.every(Boolean);
      },
      repair: async () => {
        for (const placement of placements) {
          await placement.repair();
        }
      },
      messages: MESSAGES,
    }),
    close: () => processes.close(),
  };
}

/** Where PulseAudio really put the stream of one helper program. */
class StreamPlacement {
  readonly #kind: StreamKind;
  readonly #processId: number | undefined;
  readonly #deviceName: string;
  /** Set if the stream was found on a wrong device. */
  #misplacedStream: number | null = null;

  constructor(kind: StreamKind, processId: number | undefined, deviceName: string) {
    this.#kind = kind;
    this.#processId = processId;
    this.#deviceName = deviceName;
  }

  async isCorrect(): Promise<boolean> {
    this.#misplacedStream = null;
    const [streams, devices] = await Promise.all([
      listPulse(this.#kind.streams),
      listPulse(this.#kind.devices),
    ]);
    const device = devices.find(({ name }) => name === this.#deviceName);
    if (!device) {
      throw new Error(t`Target device missing: ${this.#deviceName}`);
    }
    const stream = streams.find(
      ({ properties }) =>
        String(properties?.['application.process.id']) === String(this.#processId),
    );
    if (!stream) {
      return false;
    }
    if (this.#kind.deviceOf(stream) === device.index) {
      return true;
    }
    this.#misplacedStream = stream.index;
    return false;
  }

  async repair(): Promise<void> {
    if (this.#misplacedStream === null) {
      return;
    }
    const streamId = String(this.#misplacedStream);
    await runProgram(
      'pactl',
      [this.#kind.moveCommand, streamId, this.#deviceName],
      CHECK_TIMEOUT_MS,
    );
  }
}

async function listPulse(kind: string): Promise<PulseObject[]> {
  const output = await runProgram('pactl', ['-f', 'json', 'list', kind], CHECK_TIMEOUT_MS);
  return JSON.parse(output) as PulseObject[];
}
