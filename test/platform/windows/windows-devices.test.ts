import { afterEach, expect, test } from 'bun:test';
import { once } from 'node:events';
import type { AudioConfig } from '../../../src/config/bridge-config.ts';
import type { AudioDevices } from '../../../src/platform/types.ts';
import { openWindowsDevices } from '../../../src/platform/windows/audio/windows-devices.ts';
import { sleep } from '../../../src/shared/sleep.ts';

const config: AudioConfig = {
  backend: 'windows',
  captureDevice: '1',
  playbackDevice: '2',
  python: process.execPath,
};

let devices: AudioDevices | undefined;
afterEach(() => devices?.close());

test('a missing Python stops the bridge with its name', async () => {
  const failure = Promise.withResolvers<string>();
  devices = openWindowsDevices({ ...config, python: '/no/python.exe' }, failure.resolve);
  devices.capture.on('error', () => {});
  expect(await failure.promise).toContain('/no/python.exe');
});

test('a helper that ends by itself stops the bridge, but not after closing', async () => {
  // Bun cannot run the Python file, so both programs end at once.
  const failure = Promise.withResolvers<string>();
  const reasons: string[] = [];
  devices = openWindowsDevices(config, (reason) => {
    reasons.push(reason);
    failure.resolve(reason);
  });
  await failure.promise;
  devices.close();
  const count = reasons.length;
  await Promise.race([once(devices.capture, 'close'), sleep(500)]);
  expect(reasons).toHaveLength(count);
});
