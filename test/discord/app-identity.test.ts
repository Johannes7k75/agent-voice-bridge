import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidAvatarFile, resolveAppIdentity } from '../../src/discord/app-identity.ts';
import { createLinuxAppCatalog } from '../../src/platform/linux/app-catalog.ts';

function withTempDirs(run: (appDir: string, iconDir: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'dot-voice-bridge-id-'));
  const appDir = join(root, 'applications');
  const iconDir = join(root, 'icons');
  mkdirSync(appDir, { recursive: true });
  mkdirSync(iconDir, { recursive: true });
  try {
    run(appDir, iconDir);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('parses [Desktop Entry] only, handles env/quoted Exec, and skips url-handler entries', () => {
  withTempDirs((appDir, iconDir) => {
    writeFileSync(
      join(appDir, 'antigravity-url-handler.desktop'),
      `[Desktop Entry]
Name=Antigravity URL
Exec=/usr/bin/antigravity --open-url %u
Icon=wrong-icon
NoDisplay=true
`,
    );
    writeFileSync(
      join(appDir, 'antigravity.desktop'),
      `[Desktop Entry]
Name=Antigravity
Name[de]=Anti-Gravity DE
Exec=env FOO=1 "/usr/bin/antigravity" %U
Icon=antigravity
StartupWMClass=Antigravity

[Desktop Action new-window]
Name=New Window
Exec=/usr/bin/antigravity --new-window
`,
    );
    const pngPath = join(iconDir, 'antigravity.png');
    writeFileSync(pngPath, Buffer.from([137, 80, 78, 71]));
    writeFileSync(join(iconDir, 'antigravity.svg'), '<svg></svg>');

    const profile = resolveAppIdentity(
      'antigravity',
      'Fallback',
      createLinuxAppCatalog({ applicationDirs: [appDir], iconDirs: [iconDir] }),
      { apps: {} },
    );
    expect(profile).toEqual({ name: 'Antigravity', icon: pngPath });
  });
});

test('ignores SVG-only icons, respects custom overrides and useDefault, and clamps long names', () => {
  withTempDirs((appDir, iconDir) => {
    writeFileSync(join(iconDir, 'vector-only.svg'), '<svg></svg>');
    const customPng = join(iconDir, 'custom.png');
    writeFileSync(customPng, Buffer.from([137, 80, 78, 71]));
    expect(isValidAvatarFile(join(iconDir, 'vector-only.svg'))).toBe(false);
    expect(isValidAvatarFile(customPng)).toBe(true);

    expect(
      resolveAppIdentity(
        'vector-only',
        'A very long application display name exceeding thirty two chars',
        createLinuxAppCatalog({ applicationDirs: [appDir], iconDirs: [iconDir] }),
        { apps: {} },
      ),
    ).toEqual({ name: 'A very long application display' });

    expect(
      resolveAppIdentity(
        'antigravity',
        'Antigravity',
        createLinuxAppCatalog({ applicationDirs: [appDir], iconDirs: [iconDir] }),
        { apps: { Antigravity: { name: 'AGY Bot', icon: customPng } } },
      ),
    ).toEqual({ name: 'AGY Bot', icon: customPng });

    expect(
      resolveAppIdentity(
        'antigravity',
        'Antigravity',
        createLinuxAppCatalog({ applicationDirs: [appDir], iconDirs: [iconDir] }),
        { apps: { antigravity: { useDefault: true, name: 'Ignored' } } },
      ),
    ).toEqual({ useDefault: true, name: 'Antigravity' });
  });
});

test('a look saved for the installed app also counts for the name of its running program', () => {
  withTempDirs((appDir, iconDir) => {
    writeFileSync(
      join(appDir, 'antigravity.desktop'),
      '[Desktop Entry]\nName=Antigravity\nExec=/usr/bin/antigravity %U\n',
    );
    const catalog = createLinuxAppCatalog({ applicationDirs: [appDir], iconDirs: [iconDir] });
    const nameOf = (saved: string, running: string, runningName?: string) =>
      resolveAppIdentity(running, runningName, catalog, { apps: { [saved]: { name: 'Mine' } } })
        .name;
    expect(nameOf('antigravity', 'antigravity-app', 'Antigravity')).toBe('Mine');
    expect(nameOf('antigravity-app', 'antigravity')).toBe('Mine');
    expect(nameOf('firefox', 'antigravity')).toBe('Antigravity');
    expect(nameOf('firefox', 'chromium')).toBe('chromium');
  });
});
