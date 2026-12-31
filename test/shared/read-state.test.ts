import { expect, test } from 'bun:test';
import { compareIds } from '../../src/direct-messages/read-state.ts';

test('Discord IDs sort without losing precision and equal IDs compare equally', () => {
  expect(compareIds('999999999999999998', '999999999999999999')).toBe(-1);
  expect(compareIds('999999999999999999', '999999999999999998')).toBe(1);
  expect(compareIds('999999999999999999', '999999999999999999')).toBe(0);
});
