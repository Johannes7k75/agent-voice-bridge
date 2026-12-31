import { z } from 'zod';
import { fittingEntries } from '../shared/schemas.ts';
import { withoutUndefined } from '../shared/values.ts';

/** How an app appears on Discord, as far as the user has chosen it. */
export interface ProfileOverride {
  name?: string | null;
  icon?: string | null;
  useDefault?: boolean;
}

export interface ProfileConfig {
  /** By the ID of the app. */
  apps: Record<string, ProfileOverride>;
}

const textSchema = z.string().trim().min(1).optional().catch(undefined);
const flagSchema = z.boolean().optional().catch(undefined);
const overrideSchema = z
  .object({ name: textSchema, icon: textSchema, use_default: flagSchema, useDefault: flagSchema })
  .transform(({ name, icon, use_default, useDefault }): ProfileOverride =>
    withoutUndefined({ name, icon, useDefault: use_default ?? useDefault }),
  );
const overridesSchema = fittingEntries(overrideSchema).transform((overrides) => {
  const named = Object.entries(overrides).map(([id, override]) => [id.trim(), override] as const);
  return Object.fromEntries(named.filter(([id]) => id));
});
const mappingsSchema = z.object({ apps: overridesSchema }).partial();

/** Reads the names and pictures of the apps from `[mappings.apps.*]`. Anything unusable is left out. */
export function parseMappings(raw: unknown): ProfileConfig {
  return { apps: mappingsSchema.safeParse(raw).data?.apps ?? {} };
}
