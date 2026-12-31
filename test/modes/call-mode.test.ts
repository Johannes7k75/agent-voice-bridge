import { expect, spyOn, test } from 'bun:test';
import type { RunningBridge } from '../../src/modes/bridge-process.ts';
import { type CallMode, type CallModeSystem, runCallMode } from '../../src/modes/call-mode.ts';
import { createChatGptMode } from '../../src/modes/chatgpt-mode.ts';
import { createClaudeMode } from '../../src/modes/claude-mode.ts';
import { AudioGraph } from '../../src/pipewire/audio-graph.ts';
import type { AppCall, RoutePlan } from '../../src/pipewire/route-plan.ts';
import type { MuteRequest } from '../../src/shared/mute-request.ts';
import { pretendJournal } from '../support/audio-system.ts';
import { EventLog } from '../support/events.ts';

const SINKS = { output: 'claude_bridge_out', microphone: 'claude_bridge_in' };
const MUTE_ANNA: MuteRequest = { type: 'mute', muted: true, name: 'Anna' };
const CALL: AppCall = { outputNode: 1, inputNode: 2, outputSerial: 11, inputSerial: 12 };
const PLAN: RoutePlan = { desired: [], missing: [], originals: [], portSerials: new Map() };
const CLEANUP = ['bridge stopped', 'route restored', 'devices removed'];

interface Scenario {
  /** What the search for a call finds, one entry per look. The last one stays. */
  calls?: (AppCall | null)[];
  /** Results of the route checks. The last one stays. */
  routeChecks?: (boolean | Error)[];
  /** What the app says while no call is found, one entry per look. */
  reasons?: (string | null)[];
  toleratedMisses?: number;
  bridgeConnects?: boolean;
  /** Ctrl+C at this moment. */
  abortAtMs?: number;
  bridgeExitsAtMs?: number;
  failAt?: 'devices' | 'plan' | 'apply' | 'restore';
  otherBridgeAt?: 'start' | 'call';
}

const next = <T>(results: T[]): T | undefined =>
  results.length > 1 ? results.shift() : results[0];

/** Runs a whole call in simulated time and records in which order things happen. */
async function simulate(scenario: Scenario) {
  const steps: string[] = [];
  const log = new EventLog();
  const user = new AbortController();
  const calls = scenario.calls ?? [CALL];
  const reasons = scenario.reasons ?? [null];
  const routeChecks = scenario.routeChecks ?? [true];
  let now = 0;
  let checks = 0;
  let bridgeChecks = 0;
  let journalClosed = false;
  const step = (name: string, failure?: Scenario['failAt']) => {
    steps.push(name);
    if (failure && failure === scenario.failAt) {
      throw new Error(`${failure} kaputt`);
    }
  };

  const mode: CallMode = {
    assistant: 'claude',
    appName: 'Claude',
    findCall: () => next(calls) ?? null,
    explainMissingCall: () => next(reasons) ?? null,
    planRoute: () => {
      step('route planned', 'plan');
      return PLAN;
    },
    isRouteIntact: () => {
      checks++;
      const result = next(routeChecks) ?? false;
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
    sinks: SINKS,
    devices: {
      create: async () => step('devices created', 'devices'),
      remove: async () => step('devices removed'),
    },
    checkIntervalMs: 250,
    toleratedMisses: scenario.toleratedMisses ?? 0,
    routeLostHint: 'Hinweis.',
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
  const system: CallModeSystem = {
    assertNoOtherBridge: async () => {
      const moment = bridgeChecks++ ? 'call' : 'start';
      if (moment === scenario.otherBridgeAt) {
        throw new Error('läuft bereits');
      }
    },
    repairLeftovers: async () => {},
    openJournal: () => journal,
    readGraph: async () => new AudioGraph([]),
    applyRoute: async () => step('route applied', 'apply'),
    restoreRoute: async () => step('route restored', 'restore'),
    startBridge: ({ sinks }) => {
      expect(sinks).toBe(SINKS);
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
    await runCallMode(mode, {
      report: log.report,
      signal: user.signal,
      onMute: (listener) => (mute = listener),
      system,
    });
  } catch (reason) {
    error = (reason as Error).message;
  }
  return { steps, error, checks, log, muteRequests, journalClosed, endedAtMs: now };
}

test('a call is connected step by step and taken down in the reverse order', async () => {
  const { steps, error } = await simulate({ routeChecks: [true, true, true, false] });
  expect(error).toBeNull();
  expect(steps).toEqual([
    'devices created',
    'route planned',
    'route applied',
    'bridge started',
    ...CLEANUP,
  ]);
});

test('nothing is touched until the same call was seen three times', async () => {
  const other: AppCall = { ...CALL, outputSerial: 99 };
  const unstable = [CALL, CALL, null, CALL, CALL, other, other, null];
  const { steps, log } = await simulate({ calls: unstable });
  expect(steps).toEqual(['devices removed']);
  expect(log.texts('message')).toEqual(['No Claude call connected.']);
});

test('without a call it gives up after five minutes', async () => {
  const { endedAtMs, error } = await simulate({ calls: [null] });
  expect(error).toBeNull();
  expect(endedAtMs).toBe(300_000);
});

test('Ctrl+C ends the waiting and a running call, always with the full cleanup', async () => {
  const waiting = await simulate({ calls: [null], abortAtMs: 1000 });
  expect(waiting.steps).toEqual(['devices removed']);
  const running = await simulate({ abortAtMs: 60_000 });
  expect(running.steps.slice(-3)).toEqual(CLEANUP);
  expect(running.error).toBeNull();
});

test('no bridge starts if Ctrl+C comes while the route is being set', async () => {
  // Three looks for the call take 1000 ms, then the route settles.
  const { steps } = await simulate({ abortAtMs: 1300 });
  expect(steps).not.toContain('bridge started');
  expect(steps.slice(-2)).toEqual(['route restored', 'devices removed']);
});

test('one single failed check is tolerated only where the mode allows it', async () => {
  const oneMiss = () => [true, true, false, true, true, false, false];
  const strict = await simulate({ routeChecks: oneMiss(), toleratedMisses: 0 });
  expect(strict.checks).toBe(3);
  const tolerant = await simulate({ routeChecks: oneMiss(), toleratedMisses: 1 });
  expect(tolerant.checks).toBe(7);
  expect(createClaudeMode(SINKS)).toMatchObject({ toleratedMisses: 0, checkIntervalMs: 250 });
  expect(createChatGptMode(SINKS)).toMatchObject({ toleratedMisses: 1, checkIntervalMs: 500 });
});

test('a route that does not hold never gets a bridge', async () => {
  const { steps, error } = await simulate({ routeChecks: [false] });
  expect(error).toContain('did not persist');
  expect(steps).not.toContain('bridge started');
  expect(steps.slice(-2)).toEqual(['route restored', 'devices removed']);
});

test('if the route can not be checked any more, everything is taken down', async () => {
  const { steps, error } = await simulate({ routeChecks: [true, true, new Error('pw-dump')] });
  expect(error).toBe('pw-dump');
  expect(steps.slice(-3)).toEqual(CLEANUP);
});

test('a bridge that does not get ready or that ends takes everything down', async () => {
  const notReady = await simulate({ bridgeConnects: false });
  expect(notReady.error).toBe('Discord bot not ready.');
  expect(notReady.endedAtMs).toBeWithin(36_000, 38_000);
  expect(notReady.steps.slice(-3)).toEqual(CLEANUP);

  const ended = await simulate({ bridgeExitsAtMs: 10_000 });
  expect(ended.error).toBeNull();
  expect(ended.steps.slice(-3)).toEqual(CLEANUP);
});

test('a call ends after two hours at the latest', async () => {
  const { endedAtMs } = await simulate({});
  expect(endedAtMs).toBeWithin(7_200_000, 7_202_000);
});

test.each([
  ['devices', ['devices created', 'devices removed']],
  ['plan', ['devices created', 'route planned', 'devices removed']],
  [
    'apply',
    ['devices created', 'route planned', 'route applied', 'route restored', 'devices removed'],
  ],
] as const)(
  'a failure while preparing (%s) undoes exactly what was done',
  async (failAt, steps) => {
    const result = await simulate({ failAt });
    expect(result.error).toBe(`${failAt} kaputt`);
    expect(result.steps).toEqual([...steps]);
  },
);

test('even if the route can not be restored, the devices are removed and it is reported', async () => {
  const { steps, error, log } = await simulate({ failAt: 'restore', abortAtMs: 5000 });
  expect(error).toBeNull();
  expect(steps.at(-1)).toBe('devices removed');
  expect(log.texts('message').at(-1)).toContain('were not fully restored');
});

test('it never starts next to another bridge', async () => {
  for (const otherBridgeAt of ['start', 'call'] as const) {
    const { steps, error } = await simulate({ otherBridgeAt });
    expect(error).toBe('läuft bereits');
    expect(steps).toEqual(['devices removed']);
  }
});

test('muting in the window reaches the running bridge', async () => {
  const { muteRequests } = await simulate({ routeChecks: [true, true, false] });
  expect(muteRequests).toEqual([MUTE_ANNA]);
});

test('while waiting it says once what is missing, but not for a short moment', async () => {
  const short = [null, 'kurz', 'kurz', null];
  const { log } = await simulate({ calls: [null], reasons: short });
  expect(log.texts('message')).toEqual(['No Claude call connected.']);
  const lasting = await simulate({ calls: [null], reasons: ['not using a microphone'] });
  expect(lasting.log.texts('message')).toEqual([
    'not using a microphone',
    'No Claude call connected.',
  ]);
});

test('the journal of the connections is kept if they could not be put back', async () => {
  const usual = await simulate({ routeChecks: [true, true, false] });
  expect(usual.journalClosed).toBe(true);
  const broken = await simulate({ routeChecks: [true, true, false], failAt: 'restore' });
  expect(broken.journalClosed).toBe(false);
});
