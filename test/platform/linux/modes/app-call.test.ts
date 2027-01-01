import { expect, spyOn, test } from 'bun:test';
import {
  type AppModeSystem,
  describeAppAudio,
  runAppMode,
} from '../../../../src/platform/linux/modes/app-mode.ts';
import type { RunningBridge } from '../../../../src/platform/linux/modes/bridge-process.ts';
import type { AudioGraph } from '../../../../src/platform/linux/pipewire/audio-graph.ts';
import { appSinks } from '../../../../src/platform/linux/pipewire/bridge-sinks.ts';
import type { MuteRequest } from '../../../../src/shared/mute-request.ts';
import { pretendJournal } from '../../../support/audio-system.ts';
import { EventLog } from '../../../support/events.ts';
import { graphOf, link, node, sink, stereoPorts } from '../../../support/pipewire.ts';

const SINKS = appSinks('claude');
const MUTE_ANNA: MuteRequest = { type: 'mute', muted: true, name: 'Anna' };
const CLEANUP = ['bridge stopped', 'route restored', 'devices removed'];

/** Claude Desktop with its voice (1) and microphone (2), between real devices and the bridge. */
function claudeGraph(isRouted: boolean, microphone: 'running' | 'idle' | 'closed'): AudioGraph {
  const app = { binary: 'claude-desktop' };
  const hasMicrophone = microphone !== 'closed';
  const nodes = [
    node(1, 'Claude', { ...app, mediaClass: 'Stream/Output/Audio' }),
    sink(3, SINKS.output),
    sink(4, SINKS.microphone),
    sink(5, 'Speakers'),
    node(6, 'Microphone', { mediaClass: 'Audio/Source' }),
  ];
  const ports = [
    ...stereoPorts([10, 11], 1, 'out'),
    ...stereoPorts([14, 15], 3, 'in'),
    ...stereoPorts([16, 17], 4, 'out'),
    ...stereoPorts([18, 19], 5, 'in'),
    ...stereoPorts([20, 21], 6, 'out'),
  ];
  const links = isRouted
    ? [link(1, 3, 10, 14), link(1, 3, 11, 15)]
    : [link(1, 5, 10, 18), link(1, 5, 11, 19)];
  if (hasMicrophone) {
    nodes.push(node(2, 'input', { ...app, mediaClass: 'Stream/Input/Audio', state: microphone }));
    ports.push(...stereoPorts([12, 13], 2, 'in'));
    links.push(
      ...(isRouted
        ? [link(4, 2, 16, 12), link(4, 2, 17, 13)]
        : [link(6, 2, 20, 12), link(6, 2, 21, 13)]),
    );
  }
  return graphOf(nodes, ports, links);
}

interface Scenario {
  hasStreams?: boolean;
  /** The app never uses a microphone. */
  onlyPlays?: boolean;
  /** Between these moments, the microphone is not used. */
  microphoneBreak?: { from: number; until?: number; state: 'idle' | 'closed' };
  routeHolds?: boolean;
  /** Another program moves the app back to the speakers at this moment. */
  redirectedAtMs?: number;
  graphFailsAtMs?: number;
  bridgeConnects?: boolean;
  /** Ctrl+C at this moment. */
  abortAtMs?: number;
  bridgeExitsAtMs?: number;
  failAt?: 'devices' | 'apply' | 'restore';
  otherBridgeAt?: 'start' | 'call';
}

/** Runs a whole call in simulated time and records in which order things happen. */
async function simulate(scenario: Scenario) {
  const steps: string[] = [];
  const log = new EventLog();
  const user = new AbortController();
  let now = 0;
  let isRouted = false;
  let bridgeChecks = 0;
  let journalClosed = false;
  const step = (name: string, failure?: Scenario['failAt']) => {
    steps.push(name);
    if (failure && failure === scenario.failAt) {
      throw new Error(`${failure} kaputt`);
    }
  };
  const microphone = () => {
    const pause = scenario.microphoneBreak;
    if (scenario.onlyPlays) {
      return 'closed';
    }
    return pause && now >= pause.from && now < (pause.until ?? Infinity) ? pause.state : 'running';
  };

  let mute: (request: MuteRequest) => void = () => {};
  const muteRequests: MuteRequest[] = [];
  const bridge: RunningBridge = {
    mute: (request) => void muteRequests.push(request),
    get isConnected() {
      return scenario.bridgeConnects ?? true;
    },
    get hasExited() {
      return now >= (scenario.bridgeExitsAtMs ?? Infinity);
    },
    stop: async () => step('bridge stopped'),
  };
  const journal = pretendJournal();
  spyOn(journal, 'routesRestored').mockImplementation(() => void (journalClosed = true));
  const system: AppModeSystem = {
    assertNoOtherBridge: async () => {
      const moment = bridgeChecks++ ? 'call' : 'start';
      if (moment === scenario.otherBridgeAt) {
        throw new Error('läuft bereits');
      }
    },
    repairLeftovers: async () => {},
    openJournal: () => journal,
    readGraph: async () => {
      if (now >= (scenario.graphFailsAtMs ?? Infinity)) {
        throw new Error('pw-dump');
      }
      if (scenario.hasStreams === false) {
        return graphOf([]);
      }
      const wasRedirected = now >= (scenario.redirectedAtMs ?? Infinity);
      return claudeGraph(isRouted && !wasRedirected, microphone());
    },
    applyRoute: async () => {
      step('route applied', 'apply');
      isRouted = scenario.routeHolds ?? true;
    },
    restoreRoute: async () => step('route restored', 'restore'),
    startBridge: ({ sinks }) => {
      expect(sinks).toEqual(SINKS);
      step('bridge started');
      queueMicrotask(() => mute(MUTE_ANNA));
      return bridge;
    },
    sleep: async (ms) => {
      now += ms;
      if (now >= (scenario.abortAtMs ?? Infinity)) {
        user.abort();
      }
    },
    now: () => now,
  };

  let error: string | null = null;
  try {
    await runAppMode(
      {
        appId: 'claude-desktop',
        name: 'Claude',
        sinks: SINKS,
        devices: {
          create: async () => step('devices created', 'devices'),
          remove: async () => step('devices removed'),
        },
      },
      { report: log.report, signal: user.signal, onMute: (listener) => (mute = listener), system },
    );
  } catch (reason) {
    error = (reason as Error).message;
  }
  return { steps, error, log, muteRequests, journalClosed, endedAtMs: now };
}

test('hanging up ends the call after a minute, taken down in the reverse order', async () => {
  for (const state of ['closed', 'idle'] as const) {
    const { steps, error, log, endedAtMs } = await simulate({
      microphoneBreak: { from: 10_000, state },
    });
    expect(error).toBeNull();
    expect(steps).toEqual(['devices created', 'route applied', 'bridge started', ...CLEANUP]);
    expect(log.texts('message').at(-1)).toContain('Claude has not used its microphone');
    expect(endedAtMs).toBeWithin(69_000, 71_000);
  }
});

test('a short break of the microphone does not end the call', async () => {
  const { endedAtMs } = await simulate({
    microphoneBreak: { from: 10_000, until: 60_000, state: 'idle' },
  });
  expect(endedAtMs).toBeGreaterThan(7_000_000);
});

test('an app that only plays something stays connected, for two hours at the latest', async () => {
  const { endedAtMs, error } = await simulate({ onlyPlays: true });
  expect(error).toBeNull();
  expect(endedAtMs).toBeWithin(7_200_000, 7_202_000);
});

test('without any streams it gives up after five minutes', async () => {
  const { endedAtMs, error, steps, log } = await simulate({ hasStreams: false });
  expect(error).toBeNull();
  expect(steps).toEqual(['devices removed']);
  expect(endedAtMs).toBe(300_000);
  expect(log.texts('message')).toEqual(['No audio streams from Claude connected.']);
});

test('Ctrl+C ends the waiting and a running call, always with the full cleanup', async () => {
  const waiting = await simulate({ hasStreams: false, abortAtMs: 1000 });
  expect(waiting.steps).toEqual(['devices removed']);
  const running = await simulate({ abortAtMs: 60_000 });
  expect(running.steps.slice(-3)).toEqual(CLEANUP);
  expect(running.error).toBeNull();
});

test('no bridge starts if Ctrl+C comes while the route is being set', async () => {
  // Two looks for the streams take 250 ms, then the route settles.
  const { steps } = await simulate({ abortAtMs: 500 });
  expect(steps).toEqual(['devices created', 'route applied', 'route restored', 'devices removed']);
});

test('a route that does not hold never gets a bridge', async () => {
  const { steps, error } = await simulate({ routeHolds: false });
  expect(error).toContain('did not persist');
  expect(steps).not.toContain('bridge started');
  expect(steps.slice(-2)).toEqual(['route restored', 'devices removed']);
});

test('sound that is moved elsewhere ends the call at once', async () => {
  const { steps, log, endedAtMs } = await simulate({ redirectedAtMs: 10_000 });
  expect(endedAtMs).toBeWithin(10_000, 11_000);
  expect(steps.slice(-3)).toEqual(CLEANUP);
  expect(log.texts('message').at(-1)).toContain('audio route changed');
});

test('if the route can not be checked any more, everything is taken down', async () => {
  const { steps, error } = await simulate({ graphFailsAtMs: 10_000 });
  expect(error).toBe('pw-dump');
  expect(steps.slice(-3)).toEqual(CLEANUP);
});

test('a bridge that does not get ready or that ends takes everything down', async () => {
  const notReady = await simulate({ bridgeConnects: false });
  expect(notReady.error).toBe('Discord bot not ready.');
  expect(notReady.endedAtMs).toBeWithin(35_000, 37_000);
  expect(notReady.steps.slice(-3)).toEqual(CLEANUP);

  const ended = await simulate({ bridgeExitsAtMs: 10_000 });
  expect(ended.error).toBeNull();
  expect(ended.steps.slice(-3)).toEqual(CLEANUP);
});

test.each([
  ['devices', ['devices created', 'devices removed']],
  ['apply', ['devices created', 'route applied', 'route restored', 'devices removed']],
] as const)(
  'a failure while preparing (%s) undoes exactly what was done',
  async (failAt, steps) => {
    const result = await simulate({ failAt });
    expect(result.error).toBe(`${failAt} kaputt`);
    expect(result.steps).toEqual([...steps]);
  },
);

test('a route that can not be restored is reported and stays in the journal', async () => {
  const usual = await simulate({ abortAtMs: 5000 });
  expect(usual.journalClosed).toBe(true);
  const broken = await simulate({ failAt: 'restore', abortAtMs: 5000 });
  expect(broken.error).toBeNull();
  expect(broken.steps.at(-1)).toBe('devices removed');
  expect(broken.log.texts('message').at(-1)).toContain('were not fully restored');
  expect(broken.journalClosed).toBe(false);
});

test('it never starts next to another bridge', async () => {
  for (const otherBridgeAt of ['start', 'call'] as const) {
    const { steps, error } = await simulate({ otherBridgeAt });
    expect(error).toBe('läuft bereits');
    expect(steps).toEqual(['devices removed']);
  }
});

test('muting in the window reaches the running bridge', async () => {
  const { muteRequests } = await simulate({ abortAtMs: 5000 });
  expect(muteRequests).toEqual([MUTE_ANNA]);
});

test('the check shows the streams of one app only', () => {
  const lines = describeAppAudio(claudeGraph(false, 'idle'), 'claude-desktop');
  expect(lines).toEqual([
    'Audio streams: 2',
    'Stream/Output/Audio | – | active',
    'Stream/Input/Audio | – | inactive',
  ]);
  expect(describeAppAudio(claudeGraph(false, 'idle'), 'chatgpt')).toEqual(['Audio streams: 0']);
});
