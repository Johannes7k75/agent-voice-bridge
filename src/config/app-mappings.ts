import { booleanOf, isRecord, textOf, withoutUndefined } from '../shared/values.ts';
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

/** The desktop apps of the assistants. They are in the settings like every other app. */
export const ASSISTANT_APPS: Record<Assistant, { id: string; name: string }> = {
  claude: { id: 'claude-desktop', name: 'Claude' },
  chatgpt: { id: 'chatgpt', name: 'ChatGPT' },
};

/** Reads the names and pictures of the apps. Anything unusable is left out. */
export function parseMappings(raw: unknown): ProfileConfig {
  const { claude, chatgpt, apps } = isRecord(raw) ? raw : {};
  // Older files keep the assistants beside the apps.
  const older = parseOverrides({
    [ASSISTANT_APPS.claude.id]: claude,
    [ASSISTANT_APPS.chatgpt.id]: chatgpt,
  });
  const olderChatGpt = older[ASSISTANT_APPS.chatgpt.id];
  // There, ChatGPT without a name and picture meant the look of the bot account.
  if (olderChatGpt && !olderChatGpt.name && !olderChatGpt.icon) {
    olderChatGpt.useDefault = true;
  }
  return {
    apps: {
      [ASSISTANT_APPS.claude.id]: {},
      [ASSISTANT_APPS.chatgpt.id]: { useDefault: true },
      ...older,
      ...parseOverrides(apps),
    },
  };
}

function parseOverrides(raw: unknown): Record<string, ProfileOverride> {
  if (!isRecord(raw)) {
    return {};
  }
  const overrides: Record<string, ProfileOverride> = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (id.trim() && isRecord(entry)) {
      overrides[id.trim()] = parseOverride(entry);
    }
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
