import { readFileSync } from 'node:fs';
import german from '../locales/de.json';
import english from '../locales/en.json';
import { defaultConfigFilePath } from './config/config-path.ts';

export type Language = 'en' | 'de';

interface MessageGroup {
  [name: string]: string | MessageGroup;
}

type KeysOf<Group> = {
  [Name in keyof Group & string]: Group[Name] extends string
    ? Name
    : `${Name}.${KeysOf<Group[Name]>}`;
}[keyof Group & string];

/** Every key of `locales/en.json`, so that the type check finds a mistyped one. */
export type MessageKey = KeysOf<typeof english>;
type MessageValues = Readonly<Record<string, string | number>>;

const MESSAGES: Readonly<Record<Language, ReadonlyMap<string, string>>> = {
  en: flattenMessages(english),
  de: flattenMessages(german),
};

// Chosen in the settings window, it wins over the environment, also for the programs started here.
const chosenLanguage = readChosenLanguage();
if (chosenLanguage) {
  process.env.AGENT_VOICE_BRIDGE_LANGUAGE = chosenLanguage;
}

export function resolveLanguage(value: string | undefined): Language {
  return /^de(?:[-_].*)?$/i.test(value?.trim() ?? '') ? 'de' : 'en';
}

export function language(): Language {
  return resolveLanguage(process.env.AGENT_VOICE_BRIDGE_LANGUAGE);
}

/** Shows the message in the chosen language. A name like `{app}` in it is replaced by its value. */
export function t(key: MessageKey, values?: MessageValues): string {
  return translate(key, values, language());
}

export function translate(key: MessageKey, values: MessageValues = {}, locale: Language): string {
  const message = MESSAGES[locale].get(key) ?? MESSAGES.en.get(key) ?? key;
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

/** Turns the nested groups of a language file into keys like `bridge.stopped`. */
export function flattenMessages(messages: MessageGroup, prefix = ''): Map<string, string> {
  const flat = new Map<string, string>();
  for (const [name, entry] of Object.entries(messages)) {
    if (typeof entry === 'string') {
      flat.set(prefix + name, entry);
      continue;
    }
    for (const [key, message] of flattenMessages(entry, `${prefix}${name}.`)) {
      flat.set(key, message);
    }
  }
  return flat;
}

/** A damaged file is reported by whoever reads the other settings. */
function readChosenLanguage(): string | undefined {
  try {
    const path = defaultConfigFilePath();
    const config = path ? Bun.TOML.parse(readFileSync(path, 'utf8')) : {};
    const { language: chosen } = config as { language?: unknown };
    return typeof chosen === 'string' && chosen.trim() ? chosen : undefined;
  } catch {
    return undefined;
  }
}
