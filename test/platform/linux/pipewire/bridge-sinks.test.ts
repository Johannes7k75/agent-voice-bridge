import { expect, test } from 'bun:test';
import { bridgeArguments } from '../../../../src/platform/linux/modes/bridge-process.ts';
import {
  appSinks,
  BRIDGE_SINK_NAME,
  devicesWithoutApp,
  sinkDefinitions,
  sinksFor,
} from '../../../../src/platform/linux/pipewire/bridge-sinks.ts';

test('devices are named after the app, with letters that every audio system takes', () => {
  for (const [app, name] of [
    ['ChatGPT', 'chatgpt'],
    ['claude-desktop', 'claude_desktop'],
    ['Pear Desktop', 'pear_desktop'],
    ['python3.12', 'python3_12'],
    ['Müsli Café', 'musli_cafe'],
    ['x sink_name=y "z"', 'x_sink_name_y_z'],
    ['音楽', 'app'],
    ['a'.repeat(90), 'a'.repeat(40)],
  ] as const) {
    const sinks = appSinks(app);
    expect(sinks).toEqual({ output: `${name}_bridge_out`, microphone: `${name}_bridge_in` });
    for (const sink of sinkDefinitions(sinks)) {
      expect(sink.name).toMatch(BRIDGE_SINK_NAME);
      expect(`${sink.name}${sink.label}`).toMatch(/^\w+$/);
    }
  }
});

test('audio settings show readable names, and own devices keep theirs', () => {
  const labels = (output: string, microphone: string) =>
    sinkDefinitions({ output, microphone }).map(({ label }) => label);
  expect(labels('dot_bridge_out', 'dot_bridge_in')).toEqual(['Dot_Output', 'Dot_Microphone']);
  const { output, microphone } = appSinks('ChatGPT');
  expect(labels(output, microphone)).toEqual(['Chatgpt_Output', 'Chatgpt_Microphone']);
  expect(labels('claude_desktop_bridge_out', 'cable')).toEqual(['Claude_Desktop_Output', 'cable']);
});

const settings = (captureDevice: string, playbackDevice: string) => ({
  captureDevice,
  playbackDevice,
});
const AUTOMATIC = settings('dot_bridge_out.monitor', 'dot_bridge_in');

test('names from the settings may contain the app', () => {
  expect(sinksFor(AUTOMATIC, 'Firefox')).toEqual(appSinks('firefox'));
  const template = settings('{name}_voice', 'my-{name}.mic');
  const own = { output: 'pear_desktop_voice', microphone: 'my-pear_desktop.mic' };
  expect(sinksFor(template, 'Pear Desktop')).toEqual(own);
  expect(sinksFor({ ...template, captureDevice: '{name}_voice.monitor' }, 'Pear Desktop')).toEqual(
    own,
  );
  const fixed = settings('headset.monitor', 'my cable');
  expect(sinksFor(fixed, 'firefox')).toEqual({ output: 'headset', microphone: 'my cable' });
});

test('a template never adds arguments or uses one device for both directions', () => {
  for (const name of ['{name} x=y', '{name}_{app}', '"{name}"', '{name}/out']) {
    expect(() => sinksFor(settings(name, 'mic'), 'firefox')).toThrow('letters, digits');
  }
  expect(() => sinksFor(settings('{name}', '{name}'), 'firefox')).toThrow('different');
});

test('without an app, a template leads to the devices of the setup script', () => {
  expect(devicesWithoutApp(settings('{name}_bridge_out', '{name}_bridge_in'))).toEqual(AUTOMATIC);
  const fixed = settings('headset', '3');
  expect(devicesWithoutApp(fixed)).toEqual(fixed);
});

test('the bridge process is told which devices the mode has made', () => {
  const sinks = appSinks('claude-desktop');
  expect(bridgeArguments({ sinks })).toEqual([
    '--capture-device',
    'claude_desktop_bridge_out.monitor',
    '--playback-device',
    'claude_desktop_bridge_in',
  ]);
  const firefox = appSinks('firefox');
  const args = bridgeArguments({ sinks: firefox, profile: { name: 'Browser' } });
  expect(args.slice(-2)).toEqual(['--profile-name', 'Browser']);
});
