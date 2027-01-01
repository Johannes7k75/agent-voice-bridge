// Windows only: installed app lookup and icons are not implemented yet.
import type { AppCatalog } from '../types.ts';

export function createWindowsAppCatalog(): AppCatalog {
  return {
    findEntry: () => undefined,
    matchesSameInstalledApp: () => false,
    resolveIcon: () => undefined,
  };
}
