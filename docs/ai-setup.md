# Setup guide for AI agents

These are instructions for an AI agent that sets up the app for its user. As a user, copy the prompt from the [quick start](../README.md#with-an-ai-agent) into your agent instead. Talk to the user in their language.

## Rules

- **Secrets:** Never ask for the bot token or a password in chat, and never print or commit one. The user enters the token in the app. Do not read `config.toml` aloud or into the chat; name missing entries only.
- **Consent:** Only the user confirms that everybody in the channel agreed to their voice being sent to the assistant. Never switch this on yourself.
- **Ask first** before installing system packages or audio drivers, changing audio devices, joining a voice channel, restarting the computer or enabling autostart. Use official sources only.
- **Safety checks stay on.** Do not work around the list of allowed users or the checks of the audio routes, and do not record audio.
- Existing settings stay. If something fails, name the cause and the next test instead of guessing.

## 1. Check the computer

Find out the operating system and what is installed. The [requirements](platforms.md#required-programs) list everything. Ask which assistant the user wants to connect:

| Assistant                             | Linux                            | Windows        |
| ------------------------------------- | -------------------------------- | -------------- |
| Claude Desktop or ChatGPT desktop app | Connected automatically          | Not available  |
| Any other app that plays sound        | Chosen in the window             | Not available  |
| Voice call in a browser               | Chosen in the window, or by hand | Routed by hand |

Windows support is experimental; see the [platform matrix](platforms.md).

## 2. Install

In the folder of the repository:

```bash
bun install --frozen-lockfile
bun run verify
```

The window also needs Rust and the [build prerequisites](../CONTRIBUTING.md). On Windows, install the Python packages as well:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## 3. Create the bot

Guide the user through the [Discord setup](../README.md#discord-setup). They do this in their own browser. The bot only needs **View Channel**, **Connect** and **Speak** in a private, regular voice channel.

## 4. Enter the settings

Start the window with `bun run app`. Once it is built, offer `bun run install-app`, which adds it to the app menu or start menu. Under **Settings → Bot Profiles** the user:

1. enters the bot token,
2. chooses the voice channel from the list,
3. adds everybody who may take part, including other bots,
4. confirms the consent once everybody has agreed.

On Linux, the audio settings can stay as they are.

### Audio on Windows

Two separate routes are needed in Voicemeeter Banana. Never enable both buses on one strip, and never send the real microphone into them. Discord itself stays on the real microphone and headphones.

| Route                   | From the app          | Only this bus | Read by                                      |
| ----------------------- | --------------------- | ------------- | -------------------------------------------- |
| Assistant to the bridge | Voicemeeter Input     | B1            | Bridge, **From the agent**: Out B1           |
| Bridge to the assistant | Voicemeeter AUX Input | B2            | Browser of the assistant, microphone: Out B2 |

`bun run doctor` lists the devices with their numbers. Under **Settings → Bot Profiles → Audio**, enter the number of **Out B1** at **From the agent** and the number of **AUX Input** at **To the agent**. Prefer WASAPI devices. The numbers can change after a restart. Voicemeeter has to be running, otherwise both sides only hear silence.

## 5. Test

1. Run `bun run doctor` (optionally `bun run doctor -- --app <id>` to inspect an app's streams) and fix what it reports.
2. Ask the user to start a voice call with the assistant and to press **Start**.
3. Let them check: everybody hears the assistant, the assistant hears everybody but not itself, no other sound of the computer gets through, and muting works.
4. Press **Stop** and check that the usual audio devices are back.

Windows cannot check the audio routes on its own, so step 3 matters there in particular.

## 6. Hand over

Tell the user in a few sentences how to start, mute and stop the app, where the settings are, and what you could not test.
