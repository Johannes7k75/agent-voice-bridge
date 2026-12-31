import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Guild } from 'discord.js';
import { showAssistant } from '../../src/discord/server-profile.ts';
import { FakeClient } from '../support/discord.ts';

function withTempIcons(
  run: (dir: string, iconA: string, iconB: string, stateFile: string) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'dot-voice-bridge-profile-'));
  const iconA = join(dir, 'app-a.png');
  const iconB = join(dir, 'app-b.png');
  const stateFile = join(dir, 'profile-state.json');
  writeFileSync(iconA, Buffer.from([137, 80, 78, 71]));
  writeFileSync(iconB, Buffer.from([137, 80, 78, 71, 13]));
  return run(dir, iconA, iconB, stateFile).finally(() =>
    rmSync(dir, { recursive: true, force: true }),
  );
}

function setup(guildId?: string) {
  const { member, members } = new FakeClient();
  return { member, guild: { id: guildId, members } as unknown as Guild };
}

test('Claude brings its name and picture, and ChatGPT removes both', async () => {
  await withTempIcons(async (_dir, iconA) => {
    const { member, guild } = setup();
    await showAssistant(guild, 'claude', iconA);
    expect(member).toEqual({ nickname: 'Claude', avatar: iconA });
    await showAssistant(guild, 'chatgpt', iconA);
    expect(member).toEqual({ nickname: null, avatar: null });
  });
});

test('nothing is sent if everything is right already', async () => {
  const { member, guild } = setup();
  Object.assign(member, { nickname: 'Claude', avatar: 'picture' });
  guild.members.editMe = () => Promise.reject(new Error('Unnecessary change'));
  await showAssistant(guild, 'claude', '/does/not/exist.png');
});

test('without the icon only the name changes', async () => {
  const { member, guild } = setup();
  await showAssistant(guild, 'claude', '/does/not/exist.png');
  expect(member).toEqual({ nickname: 'Claude', avatar: null });
});

test('switching custom apps updates name and icon, avoids duplicate uploads, and resets on default', async () => {
  await withTempIcons(async (_dir, iconA, iconB, stateFile) => {
    const { member, guild } = setup('123456789012345678');
    await showAssistant(guild, 'chatgpt', {
      profile: { name: 'Antigravity', icon: iconA },
      stateFile,
      configFile: null,
    });
    expect(member).toEqual({ nickname: 'Antigravity', avatar: iconA });

    // Running the same app again must not call editMe (avoids Discord rate limits).
    const origEdit = guild.members.editMe.bind(guild.members);
    let calls = 0;
    guild.members.editMe = async (payload) => {
      calls++;
      return origEdit(payload);
    };
    await showAssistant(guild, 'chatgpt', {
      profile: { name: 'Antigravity', icon: iconA },
      stateFile,
      configFile: null,
    });
    expect(calls).toBe(0);

    // Switching to another app updates both name and avatar.
    await showAssistant(guild, 'chatgpt', {
      profile: { name: 'Firefox', icon: iconB },
      stateFile,
      configFile: null,
    });
    expect(member).toEqual({ nickname: 'Firefox', avatar: iconB });

    // Switching to an app without an icon clears the stale avatar.
    await showAssistant(guild, 'chatgpt', {
      profile: { name: 'Terminal' },
      stateFile,
      configFile: null,
    });
    expect(member).toEqual({ nickname: 'Terminal', avatar: null });

    // Switching back to default ChatGPT resets managed nick/avatar.
    await showAssistant(guild, 'chatgpt', { stateFile, configFile: null });
    expect(member).toEqual({ nickname: null, avatar: null });

    // A manually assigned nickname stays untouched.
    member.nickname = 'Eigener Name';
    await showAssistant(guild, 'chatgpt', { stateFile, configFile: null });
    expect(member).toEqual({ nickname: 'Eigener Name', avatar: null });
  });
});

test('reads custom Claude and ChatGPT overrides from config file', async () => {
  await withTempIcons(async (dir, iconA, _iconB, stateFile) => {
    const configFile = join(dir, 'profiles.json');
    writeFileSync(
      configFile,
      JSON.stringify({
        claude: { name: 'Claude Custom', icon: iconA },
        chatgpt: { name: 'GPT Custom', useDefault: false },
      }),
    );
    const { member, guild } = setup('123456789012345678');
    await showAssistant(guild, 'claude', { stateFile, configFile });
    expect(member).toEqual({ nickname: 'Claude Custom', avatar: iconA });

    await showAssistant(guild, 'chatgpt', { stateFile, configFile });
    expect(member).toEqual({ nickname: 'GPT Custom', avatar: null });
  });
});
