import { z } from 'zod';
import { fittingEntries } from '../shared/schemas.ts';
import { withoutUndefined } from '../shared/values.ts';
import type { Assistant } from './settings-file.ts';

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

/** The desktop apps of the assistants. How they look is in the settings, like for every other app. */
export const ASSISTANT_APPS: Record<Assistant, { id: string; name: string }> = {
  claude: { id: 'claude-desktop', name: 'Claude' },
  chatgpt: { id: 'chatgpt', name: 'ChatGPT' },
};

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
const mappingsSchema = z
  .object({ claude: z.unknown(), chatgpt: z.unknown(), apps: overridesSchema })
  .partial();

/**
 * Reads the names and pictures of the apps. Anything unusable is left out. How the assistants
 * usually look is in `config.toml` as well: the window and the example file write it there.
 */
export function parseMappings(raw: unknown): ProfileConfig {
  const { claude, chatgpt, apps } = mappingsSchema.safeParse(raw).data ?? {};
  // Older files keep the assistants beside the apps.
  const older = overridesSchema.parse({
    [ASSISTANT_APPS.claude.id]: claude,
    [ASSISTANT_APPS.chatgpt.id]: chatgpt,
  });
  const olderChatGpt = older[ASSISTANT_APPS.chatgpt.id];
  // There, ChatGPT without a name and picture meant the look of the bot account.
  if (olderChatGpt && !olderChatGpt.name && !olderChatGpt.icon) {
    olderChatGpt.useDefault = true;
  }
  return { apps: { ...older, ...apps } };
}
