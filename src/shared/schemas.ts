import { z } from 'zod';

/** Takes every entry that fits and leaves out the others. Anything but an object counts as empty. */
export function fittingEntries<Schema extends z.ZodType>(schema: Schema) {
  return z
    .record(z.string(), z.unknown())
    .catch(() => ({}))
    .transform((entries): Record<string, z.output<Schema>> => {
      const fitting = Object.entries(entries).flatMap(([key, value]) => {
        const { success, data } = schema.safeParse(value);
        return success ? [[key, data] as const] : [];
      });
      return Object.fromEntries(fitting);
    });
}

/** Takes every item that fits and leaves out the others. Anything but a list is refused. */
export function fittingItems<Schema extends z.ZodType>(schema: Schema) {
  return z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const { success, data } = schema.safeParse(item);
      return success ? [data] : [];
    }),
  );
}
