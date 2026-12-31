import { booleanOf, isRecord, textOf, withoutUndefined } from '../shared/values.ts';

/** How an app appears on Discord, as far as the user has chosen it. */
export interface ProfileOverride {
  name?: string | null;
  icon?: string | null;
  useDefault?: boolean;
}

export interface ProfileConfig {
  claude?: ProfileOverride;
  chatgpt?: ProfileOverride;
  apps?: Record<string, ProfileOverride>;
}

/** Reads the names and pictures of the apps. Anything unusable is left out. */
export function parseMappings(raw: unknown): ProfileConfig {
  if (!isRecord(raw)) return {};
  const { claude, chatgpt } = parseOverrides({ claude: raw.claude, chatgpt: raw.chatgpt });
  const apps = parseOverrides(raw.apps);
  return withoutUndefined({
    claude,
    chatgpt,
    apps: Object.keys(apps).length ? apps : undefined,
  });
}

function parseOverrides(raw: unknown): Record<string, ProfileOverride> {
  if (!isRecord(raw)) return {};
  const overrides: Record<string, ProfileOverride> = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (id.trim() && isRecord(entry)) overrides[id.trim()] = parseOverride(entry);
  }
  return overrides;
}

function parseOverride(raw: Record<string, unknown>): ProfileOverride {
  return withoutUndefined({
    name: textOf(raw.name),
    icon: textOf(raw.icon),
    useDefault: booleanOf(raw.use_default) ?? booleanOf(raw.useDefault),
  });
}
