import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareIds, ReadStateFile } from '../../src/direct-messages/read-state.ts';

const EMPTY = { channels: {}, cursors: {}, messages: {} };

test('Discord IDs sort without losing precision and equal IDs compare equally', () => {
  expect(compareIds('999999999999999998', '999999999999999999')).toBe(-1);
  expect(compareIds('999999999999999999', '999999999999999998')).toBe(1);
  expect(compareIds('999999999999999999', '999999999999999999')).toBe(0);
});

test('a missing or damaged part of the read state starts empty, the rest is kept', () => {
  const directory = mkdtempSync(join(tmpdir(), 'read-state-test-'));
  try {
    const path = join(directory, 'state.json');
    const file = new ReadStateFile(path);
    expect(file.read()).toEqual(EMPTY);
    for (const damaged of ['', '{"cursors":', 'null', '[]']) {
      writeFileSync(path, damaged);
      expect(file.read()).toEqual(EMPTY);
    }
    writeFileSync(path, '{"channels":{"1":2},"cursors":{"1":"5"}}');
    expect(file.read()).toEqual({ ...EMPTY, cursors: { 1: '5' } });
    // Every call gets objects of its own, because the caller changes them.
    file.read().channels['1'] = 'c1';
    expect(file.read().channels).toEqual({});
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
