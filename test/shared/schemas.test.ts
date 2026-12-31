import { expect, test } from 'bun:test';
import { z } from 'zod';
import { fittingEntries, fittingItems } from '../../src/shared/schemas.ts';

test('entries that do not fit are left out, and the others are kept', () => {
  const schema = fittingEntries(z.object({ name: z.string() }));
  expect(schema.parse({ a: { name: 'A' }, b: { name: 1 }, c: null })).toEqual({ a: { name: 'A' } });
  for (const nothing of [undefined, null, 'text', []]) {
    expect(schema.parse(nothing)).toEqual({});
  }
});

test('items that do not fit are left out, but something else than a list is refused', () => {
  const schema = fittingItems(z.number());
  expect(schema.parse([1, 'a', null, 2])).toEqual([1, 2]);
  expect(() => schema.parse({})).toThrow();
});
