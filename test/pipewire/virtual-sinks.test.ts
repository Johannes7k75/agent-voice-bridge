import { expect, test } from 'bun:test';
import { type SinkSystem, VirtualSinks } from '../../src/pipewire/virtual-sinks.ts';
import { graphOf, sink } from '../support/pipewire.ts';

const SINKS = [
  { name: 'test_out', label: 'Test_Output' },
  { name: 'test_in', label: 'Test_Microphone' },
];

/** A system where `test_out` exists already. */
function pretendSystem() {
  const changes: string[] = [];
  const system: SinkSystem = {
    readGraph: async () => graphOf([sink(1, 'test_out')]),
    sleep: async () => {},
    pactl: async (...args) => {
      if (args[0]?.startsWith('get-default')) {
        return 'default';
      }
      changes.push(args.join(' '));
      return '7\n';
    },
  };
  return { changes, system };
}

test('only missing devices are created, and only those are removed', async () => {
  const { changes, system } = pretendSystem();
  const devices = new VirtualSinks(SINKS, { reuseExisting: true, system });
  await devices.create();
  await devices.remove();
  expect(changes).toEqual([
    'load-module module-null-sink sink_name=test_in sink_properties=device.description=Test_Microphone',
    'unload-module 7',
  ]);
});

test('devices that must be its own are never shared', async () => {
  const { changes, system } = pretendSystem();
  await expect(new VirtualSinks(SINKS, { system }).create()).rejects.toThrow('already exist');
  expect(changes).toEqual([]);
});
