import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppModeSystem, runAppMode } from '../../../../src/platform/linux/modes/app-mode.ts';
import {
  describeLeftovers,
  findLeftovers,
  repairBeforeCall,
  repairLeftovers,
  withRepairLock,
} from '../../../../src/platform/linux/modes/audio-leftovers.ts';
import type { PortPair } from '../../../../src/platform/linux/pipewire/audio-graph.ts';
import { AudioJournal } from '../../../../src/platform/linux/pipewire/audio-journal.ts';
import { sinkDefinitions } from '../../../../src/platform/linux/pipewire/bridge-sinks.ts';
import { applyRoute, restoreRoute } from '../../../../src/platform/linux/pipewire/route-plan.ts';
import { VirtualSinks } from '../../../../src/platform/linux/pipewire/virtual-sinks.ts';
import { projectFile } from '../../../../src/shared/project-files.ts';
import { sleep } from '../../../../src/shared/sleep.ts';
import {
  PretendAudio,
  PretendComputer,
  pretendLeftoverSystem,
} from '../../../support/audio-system.ts';
import { EventLog } from '../../../support/events.ts';

const PID = 42;
/** Changes of a whole call: 14 to set it up, 14 to take it down. */
const CHANGES = 28;
const SINKS = { output: 'dot_bridge_out', microphone: 'dot_bridge_in' };
const OUTPUT_ARGUMENT = 'sink_name=dot_bridge_out sink_properties=device.description=Dot_Output';
const VOICE: PortPair[] = [
  [10, 204],
  [11, 205],
];
const MICROPHONE: PortPair[] = [
  [206, 12],
  [207, 13],
];
const NEW_VOICE: PortPair[] = [
  [14, 204],
  [15, 205],
];

let computer: PretendComputer;
beforeEach(() => {
  computer = new PretendComputer();
  computer.startProcess(PID, 1000);
});
afterEach(() => computer.remove());

/** An app with speakers and a microphone, before any bridge. */
function usualAudio(): PretendAudio {
  const audio = new PretendAudio();
  const app = { binary: 'app', appName: 'App' };
  audio.add(102, 'Speakers', { mediaClass: 'Audio/Sink' }, [204, 205], 'in');
  audio.add(103, 'Microphone', { mediaClass: 'Audio/Source' }, [206, 207], 'out');
  audio.add(1, 'app out', { ...app, mediaClass: 'Stream/Output/Audio' }, [10, 11], 'out');
  audio.add(2, 'app in', { ...app, mediaClass: 'Stream/Input/Audio' }, [12, 13], 'in');
  audio.link(...VOICE, ...MICROPHONE);
  return audio;
}

const APP_OUTPUT = { mediaClass: 'Stream/Output/Audio', binary: 'app', appName: 'App' };

function openSecondStream(audio: PretendAudio, sleeps: number): void {
  if (sleeps !== 5) {
    return;
  }
  audio.add(3, 'app out 2', APP_OUTPUT, [14, 15], 'out');
  audio.link(...NEW_VOICE);
}

/** Runs a whole call of the app mode. In the middle of it the app opens another stream. */
async function runSession(
  audio: PretendAudio,
  place = computer.place(PID),
  onSleep = openSecondStream,
): Promise<EventLog> {
  const user = new AbortController();
  const log = new EventLog();
  let sleeps = 0;
  const system: AppModeSystem = {
    assertNoOtherBridge: async () => {},
    repairLeftovers: async () => {},
    openJournal: (report) => new AudioJournal(report, place),
    readGraph: audio.readGraph,
    applyRoute: (plan) => applyRoute(plan, audio),
    restoreRoute: (plan) => restoreRoute(plan, audio),
    startBridge: () => ({
      isConnected: true,
      hasExited: false,
      mute: () => {},
      stop: async () => {},
    }),
    sleep: async () => {
      sleeps++;
      onSleep(audio, sleeps);
      if (sleeps === 40) {
        user.abort();
      }
    },
    now: () => 0,
  };
  const devices = new VirtualSinks(sinkDefinitions(SINKS), { system: audio });
  const session = runAppMode(
    { appId: 'app', sinks: SINKS, devices },
    { report: log.report, signal: user.signal, system },
  );
  await Promise.race([session, audio.crashed]);
  return log;
}

/** A session that was killed after all of its connections were made. */
async function crashedSession(audio = usualAudio()) {
  audio.crashAt = { change: 14, when: 'after' };
  await runSession(audio);
  audio.revive();
  computer.endProcess(PID);
  return { audio, system: pretendLeftoverSystem(audio, computer) };
}

const journals = () => (existsSync(computer.folder) ? readdirSync(computer.folder) : []);
const journalPath = () => join(computer.folder, journals()[0] ?? '');

interface JournalText {
  sinks: { moduleId?: string }[];
  routes: { missing: PortPair[]; portSerials: [port: number, serial: number][] }[];
}

const readJournal = () => JSON.parse(readFileSync(journalPath(), 'utf8')) as JournalText;
/** Module id of the first device in the journal. */
const firstModule = () => readJournal().sinks[0]?.moduleId ?? '';

function editJournal(change: (content: JournalText) => void): void {
  const content = readJournal();
  change(content);
  writeFileSync(journalPath(), JSON.stringify(content));
}

test('a complete call puts everything back and leaves no journal', async () => {
  const audio = usualAudio();
  const log = await runSession(audio);
  expect(log.events.filter((event) => event.type === 'message')).toEqual([]);
  expect(audio.changes).toHaveLength(CHANGES);
  expect(audio.state()).toEqual({
    modules: [],
    links: [...VOICE, ...MICROPHONE, ...NEW_VOICE].map((pair) => pair.join(':')).toSorted(),
  });
  expect(journals()).toEqual([]);
});

test('a crash at any moment can be undone completely', async () => {
  const moments = Array.from({ length: CHANGES }, (_, index) => index + 1).flatMap((change) =>
    (['before', 'after'] as const).map((when) => ({ change, when })),
  );
  await Promise.all(
    moments.map(async (moment, index) => {
      const machine = new PretendComputer();
      try {
        const pid = 100 + index;
        machine.startProcess(pid, 5);
        const audio = usualAudio();
        audio.crashAt = moment;
        await runSession(audio, machine.place(pid));
        audio.revive();
        machine.endProcess(pid);

        const system = pretendLeftoverSystem(audio, machine);
        const found = await findLeftovers(system);
        expect(audio.changes).toEqual([]);
        const result = await repairLeftovers(system);
        expect(result.problem).toBeUndefined();
        expect(result.repaired).toBe(found.devices + found.links > 0);
        expect(audio.changes.length).toBeLessThanOrEqual(found.devices + found.links);

        const { modules, links } = audio.state();
        expect(modules).toEqual([]);
        const usual = [...VOICE, ...MICROPHONE].map((pair) => pair.join(':'));
        const withNewStream = [...usual, ...NEW_VOICE.map((pair) => pair.join(':'))];
        expect([usual.toSorted(), withNewStream.toSorted()]).toContainEqual(links);
        expect(readdirSync(machine.folder)).toEqual([]);
        expect(await findLeftovers(system)).toEqual({ devices: 0, links: 0, busy: false });
      } finally {
        machine.remove();
      }
    }),
  );
});

test('the journal is private and names neither the app nor its texts', async () => {
  await crashedSession();
  // Windows has no such permissions.
  if (process.platform !== 'win32') {
    expect(statSync(journalPath()).mode & 0o777).toBe(0o600);
    expect(statSync(computer.folder).mode & 0o777).toBe(0o700);
  }
  const text = readFileSync(journalPath(), 'utf8');
  expect(text).not.toMatch(/"app|App|Speakers/);
});

test('looking for leftovers changes nothing, not even the journals', async () => {
  const { audio, system } = await crashedSession();
  const before = readFileSync(journalPath(), 'utf8');
  expect(await findLeftovers(system)).toEqual({ devices: 2, links: 12, busy: false });
  expect(audio.changes).toEqual([]);
  expect(readFileSync(journalPath(), 'utf8')).toBe(before);
});

test('nothing is touched while the writer lives', async () => {
  const { audio, system } = await crashedSession();
  computer.startProcess(PID, 1000);
  expect(await findLeftovers(system)).toEqual({ devices: 0, links: 0, busy: false });
  expect(await repairLeftovers(system)).toMatchObject({ repaired: false });
  expect(audio.changes).toEqual([]);
  expect(journals()).toHaveLength(1);
});

test('a reused process id or a dead child of the window is not the writer', async () => {
  const { system } = await crashedSession();
  computer.startProcess(PID, 2000);
  expect(await findLeftovers(system)).toMatchObject({ devices: 2 });
  computer.startProcess(PID, 1000, 'Z');
  expect(await findLeftovers(system)).toMatchObject({ devices: 2 });
});

test('a process that can not be judged counts as alive', async () => {
  const { system } = await crashedSession();
  computer.startProcess(PID, 1000);
  writeFileSync(join(computer.procFolder, String(PID), 'stat'), 'nonsense');
  expect(await findLeftovers(system)).toMatchObject({ devices: 0, links: 0 });
});

test('nothing is touched while another bridge is running', async () => {
  const { audio, system } = await crashedSession();
  system.assertNoOtherBridge = async () => {
    throw new Error('running');
  };
  const expected = { devices: 2, links: 12, busy: true };
  expect(await findLeftovers(system)).toEqual(expected);
  expect(await repairLeftovers(system)).toEqual({ ...expected, repaired: false });
  expect(audio.changes).toEqual([]);
  expect(journals()).toHaveLength(1);
});

test('a journal from before a restart of the computer is only deleted', async () => {
  const { audio, system } = await crashedSession();
  computer.restart('boot-2');
  expect(await findLeftovers(system)).toEqual({ devices: 0, links: 0, busy: false });
  expect(journals()).toHaveLength(1);
  expect(await repairLeftovers(system)).toMatchObject({ repaired: false, devices: 0 });
  expect(audio.changes).toEqual([]);
  expect(journals()).toEqual([]);
});

test('after a restart of PipeWire the same ids and serial numbers mean nothing', async () => {
  const { audio, system } = await crashedSession();
  audio.server = 2;
  expect(await repairLeftovers(system)).toMatchObject({ devices: 0, links: 0, repaired: false });
  expect(audio.changes).toEqual([]);
  expect(journals()).toEqual([]);
});

test('an incomplete answer of PipeWire keeps the journal', async () => {
  const { audio, system } = await crashedSession();
  audio.server = undefined;
  await expect(repairLeftovers(system)).rejects.toThrow('PipeWire');
  expect(audio.changes).toEqual([]);
  expect(journals()).toHaveLength(1);
});

test('a new device with the same name and module id stays', async () => {
  const { audio, system } = await crashedSession();
  const moduleId = firstModule();
  audio.removeModule(moduleId);
  audio.addNullSink(OUTPUT_ARGUMENT, moduleId);
  expect(await repairLeftovers(system)).toMatchObject({ devices: 1, repaired: true });
  expect(audio.state().modules).toEqual([OUTPUT_ARGUMENT]);
});

test('a module id that belongs to another device now is not removed', async () => {
  const { audio, system } = await crashedSession();
  const moduleId = firstModule();
  audio.removeModule(moduleId);
  audio.addNullSink('sink_name=dot_bridge_out2 x=sink_name=dot_bridge_out', moduleId);
  await repairLeftovers(system);
  expect(audio.state().modules).toHaveLength(1);
});

test('without a module id only a single new device counts', async () => {
  const { audio, system } = await crashedSession();
  editJournal((content) => {
    for (const entry of content.sinks) {
      delete entry.moduleId;
    }
  });
  audio.addNullSink(OUTPUT_ARGUMENT);
  expect(await findLeftovers(system)).toMatchObject({ devices: 1 });
});

test('devices that were there before are used but never removed', async () => {
  const audio = usualAudio();
  audio.addNullSink(OUTPUT_ARGUMENT);
  audio.crashAt = { change: 9, when: 'after' };
  await runSession(audio);
  audio.revive();
  computer.endProcess(PID);
  const system = pretendLeftoverSystem(audio, computer);
  expect(await repairLeftovers(system)).toMatchObject({ devices: 1, repaired: true });
  expect(audio.state()).toMatchObject({ modules: [OUTPUT_ARGUMENT] });
  expect(audio.state().links).toContain('10:204');
});

test('streams of an app that was closed or started again are left alone', async () => {
  const { audio, system } = await crashedSession();
  audio.removeNode(1);
  // The same port numbers, but another stream.
  audio.add(1001, 'other', { mediaClass: 'Stream/Output/Audio' }, [10, 11], 'out', 5000);
  await repairLeftovers(system);
  expect(audio.changes.join()).not.toMatch(/ 1[01]:/);
  expect(audio.state().links).toContain('206:12');
});

test('a stream that the user moved to another device stays there', async () => {
  const { audio, system } = await crashedSession();
  audio.add(104, 'Headphones', { mediaClass: 'Audio/Sink' }, [208, 209], 'in');
  const [route] = readJournal().routes;
  audio.unlink(...(route?.missing.slice(0, 2) ?? []));
  audio.link([10, 208], [11, 209]);
  await repairLeftovers(system);
  const { links } = audio.state();
  expect(links).toContain('10:208');
  expect(links).not.toContain('10:204');
});

test('a partly failed repair keeps the journal and the next one finishes it', async () => {
  const { audio, system } = await crashedSession();
  audio.failing.add('connect 10:204');
  const result = await repairLeftovers(system);
  expect(result).toMatchObject({ devices: 2, links: 12, repaired: false });
  expect(result.problem).toContain('1 audio connections');
  expect(journals()).toHaveLength(1);
  audio.failing.clear();
  expect(await repairLeftovers(system)).toMatchObject({ devices: 0, links: 1, repaired: true });
  expect(journals()).toEqual([]);
});

test('a normal cleanup that partly fails keeps the journal', async () => {
  const audio = usualAudio();
  audio.failing.add('connect 206:12');
  const log = await runSession(audio);
  expect(log.texts('message').join()).toContain('not fully restored');
  computer.endProcess(PID);
  audio.failing.clear();
  const system = pretendLeftoverSystem(audio, computer);
  expect(await findLeftovers(system)).toEqual({ devices: 0, links: 1, busy: false });
  expect(await repairLeftovers(system)).toMatchObject({ repaired: true });
});

test.each(['connect 11:502', 'connect 14:501'])(
  'a route that fails halfway is put back: %s',
  async (failure) => {
    const audio = usualAudio();
    audio.failing.add(failure);
    await runSession(audio).catch(() => {});
    expect(audio.changes).toContain(failure);
    expect(audio.state().modules).toEqual([]);
    expect(audio.state().links).toContain('10:204');
    if (failure.includes('14:')) {
      expect(audio.state().links).toContain('14:204');
    }
    expect(journals()).toEqual([]);
  },
);

test('a stream that is opened again with the same ids is put back too', async () => {
  const audio = usualAudio();
  let longestJournal = 0;
  const log = await runSession(audio, undefined, (_audio, sleeps) => {
    if (sleeps < 5 || sleeps % 3) {
      return;
    }
    longestJournal = Math.max(longestJournal, readJournal().routes.length);
    audio.removeNode(1);
    audio.add(1, 'app out', APP_OUTPUT, [10, 11], 'out', sleeps * 1000);
    audio.link(...VOICE);
  });
  expect(log.texts('message')).toEqual([]);
  expect(audio.changes.filter((change) => change === 'connect 10:501').length).toBeGreaterThan(9);
  expect(audio.state().links).toEqual(
    [...VOICE, ...MICROPHONE].map((pair) => pair.join(':')).toSorted(),
  );
  expect(longestJournal).toBeLessThanOrEqual(2);
  expect(journals()).toEqual([]);
});

test.each(['before', 'after'] as const)(
  'a device whose creation fails %s it exists leaves nothing behind',
  async (moment) => {
    const audio = usualAudio();
    audio.failingLoad = moment;
    await expect(runSession(audio)).rejects.toThrow('load failed');
    expect(audio.state().modules).toEqual([]);
    expect(journals()).toEqual([]);
  },
);

test('broken journals neither crash nor stay', async () => {
  const system = pretendLeftoverSystem(usualAudio(), computer);
  mkdirSync(computer.folder);
  const files = { '7-1.json': '{"version":', '8-1.json': '{"version":9}', '9-1.json.tmp': '' };
  for (const [name, text] of Object.entries({ ...files, 'other.txt': 'x' })) {
    writeFileSync(join(computer.folder, name), text);
  }
  expect(await findLeftovers(system)).toEqual({ devices: 0, links: 0, busy: false });
  expect(await repairLeftovers(system)).toMatchObject({ repaired: false });
  expect(journals()).toEqual(['other.txt']);
});

test('without a place for the journal the call still works, with one warning', async () => {
  const audio = usualAudio();
  writeFileSync(computer.folder, 'a file, not a folder');
  const log = await runSession(audio);
  expect(log.texts('message')).toHaveLength(1);
  expect(log.texts('message')[0]).toContain('could not be noted');
  expect(audio.state().modules).toEqual([]);
  writeFileSync(computer.folder, '');
});

test('a mode reports a repair, a failure as a warning, and nothing else', async () => {
  const reportsOf = async (repair: Parameters<typeof repairBeforeCall>[1]) => {
    const log = new EventLog();
    await repairBeforeCall(log.report, repair);
    return log.events.map((event) => ('level' in event ? `${event.level}: ${event.text}` : ''));
  };
  const nothing = { devices: 0, links: 0, busy: false, repaired: false };
  expect(await reportsOf(async () => nothing)).toEqual([]);
  const [info] = await reportsOf(async () => ({ ...nothing, links: 3, repaired: true }));
  expect(info).toMatch(/^info: .*connections restored: 3/);
  const failing = [
    async () => ({ ...nothing, problem: 'kaputt' }),
    () => Promise.reject(new Error('kaputt')),
  ];
  for (const repair of failing) {
    const [warning, ...others] = await reportsOf(repair);
    expect(warning).toMatch(/^warning: .*kaputt/);
    expect(others).toEqual([]);
  }
});

test.skipIf(process.platform !== 'linux')('two repairs never overlap', async () => {
  const steps: string[] = [];
  const repair = (name: string) =>
    withRepairLock(computer.folder, async () => {
      steps.push(`${name} starts`);
      await sleep(20);
      steps.push(`${name} ends`);
    });
  await Promise.all([repair('a'), repair('b')]);
  expect(steps).toHaveLength(4);
  expect(steps[1]).toBe(steps[0]?.replace('starts', 'ends') ?? '');
  await withRepairLock(computer.folder, async () => {
    const second = withRepairLock(computer.folder, async () => {}, 0);
    await expect(second).rejects.toThrow('still running');
  });
});

test('the answer for the window has a fixed shape', () => {
  expect(JSON.parse(describeLeftovers({ devices: 1, links: 2, busy: false }))).toEqual({
    found: 3,
    devices: 1,
    links: 2,
    busy: false,
    repaired: false,
  });
});

test('the command prints exactly one line and finds nothing without journals', () => {
  const result = Bun.spawnSync([process.execPath, projectFile('src/commands/audio-leftovers.ts')], {
    env: { ...process.env, XDG_STATE_HOME: computer.folder },
  });
  expect(result.exitCode).toBe(0);
  expect(result.stderr.toString()).toBe('');
  expect(result.stdout.toString()).toBe(
    '{"found":0,"devices":0,"links":0,"busy":false,"repaired":false}\n',
  );
});
