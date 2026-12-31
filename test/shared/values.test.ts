import { expect, test } from 'bun:test';
import {
  booleanOf,
  isRecord,
  numberOf,
  textOf,
  withoutUndefined,
} from '../../src/shared/values.ts';

test('only plain objects count as records', () => {
  expect([{}, { a: 1 }].every(isRecord)).toBe(true);
  expect([null, undefined, [], 'a', 1].some(isRecord)).toBe(false);
});

test('values of another kind are left out', () => {
  expect([' a ', '', '  ', 1, null].map(textOf)).toEqual([
    'a',
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect([0, 1.5, NaN, Infinity, '1'].map(numberOf)).toEqual([
    0,
    1.5,
    undefined,
    undefined,
    undefined,
  ]);
  expect([true, false, 'true', 0].map(booleanOf)).toEqual([true, false, undefined, undefined]);
});

test('false, zero and empty text are values, undefined is not', () => {
  const values = { a: false, b: 0, c: '', d: null, e: undefined };
  expect(Object.keys(withoutUndefined(values))).toEqual(['a', 'b', 'c', 'd']);
});
