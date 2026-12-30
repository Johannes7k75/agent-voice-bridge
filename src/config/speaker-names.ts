export type SpeakerNames = ReadonlyMap<string, string>;

const MAX_NAME_LENGTH = 24;
const NAME_PATTERN = /^\p{L}[\p{L}\p{M}\p{N} ._-]*$/u;

/**
 * Parses `SPEAKER_LABELS`, e.g. `123:Anna,456:Ben`. Names are spoken aloud and shown on screen,
 * so they come only from this setting and never from Discord.
 */
export function parseSpeakerNames(value: string, allowedIds: ReadonlySet<string>): SpeakerNames {
  const names = new Map<string, string>();
  for (const entry of value.split(',').filter(Boolean)) {
    const [id = '', ...rest] = entry.trim().split(':');
    const name = rest.join(':').trim();
    if (!allowedIds.has(id) || name.length > MAX_NAME_LENGTH || !NAME_PATTERN.test(name)) {
      throw new Error('SPEAKER_LABELS enthält eine ungültige Zuordnung.');
    }
    names.set(id, name);
  }
  return names;
}

export function speakerName(id: string, names: SpeakerNames): string {
  return names.get(id) ?? `Teilnehmer ${id.slice(-4)}`;
}
