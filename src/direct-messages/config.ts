import { parseBotToken } from '../config/bridge-config.ts';
import { listSetting, readSettings, type Settings } from '../config/settings-file.ts';
import { parseSpeakerNames, type SpeakerNames } from '../config/speaker-names.ts';

export interface DirectMessageConfig {
  token: string;
  /** Whose messages are read. */
  people: SpeakerNames;
  /** Who may give Claude work and gets status replies. */
  mayAssignWork: ReadonlySet<string>;
}

export function loadDirectMessageConfig(directory?: string): DirectMessageConfig {
  return parseDirectMessageConfig(readSettings('claude', directory));
}

export function parseDirectMessageConfig(settings: Settings): DirectMessageConfig {
  const token = parseBotToken(settings);
  const allowedIds = new Set(listSetting(settings, 'ALLOWED_USER_IDS'));
  const people = parseSpeakerNames(settings.SPEAKER_LABELS ?? '', allowedIds);
  if (!people.size) {
    throw new Error(
      'SPEAKER_LABELS muss die Personen enthalten, deren Direktnachrichten gelesen werden.',
    );
  }
  // Its own list on purpose: being allowed in the voice channel does not allow giving Claude work.
  const mayAssignWork = new Set(listSetting(settings, 'DM_TASK_USER_IDS'));
  if ([...mayAssignWork].some((id) => !people.has(id))) {
    throw new Error('DM_TASK_USER_IDS darf nur IDs enthalten, die auch in SPEAKER_LABELS stehen.');
  }
  return { token, people, mayAssignWork };
}
