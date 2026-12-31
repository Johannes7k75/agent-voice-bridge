import { readFileSync } from 'node:fs';
import german from '../locales/de.json';
import { defaultConfigFilePath } from './config/config-path.ts';

export type Language = 'en' | 'de';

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

export function translate(key: string, values: readonly unknown[], locale: Language): string {
  const catalog: Readonly<Record<string, string>> = german;
  const message = locale === 'de' ? (catalog[key] ?? key) : key;
  return message.replace(/\{(\d+)\}/g, (placeholder, index: string) =>
    Number(index) < values.length ? String(values[Number(index)]) : placeholder,
  );
}

export function t(parts: TemplateStringsArray, ...values: unknown[]): string {
  const key = parts.reduce((text, part, index) => `${text}{${index - 1}}${part}`);
  return translate(key, values, language());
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
