# Windows (experimental)

Install Bun, Python 3 and Voicemeeter Banana from official sources. Audio-driver installation may require a reboot. In PowerShell, from the project root:

```powershell
bun install --frozen-lockfile
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Use two separate paths in Voicemeeter Banana. Disable every other routing button on each strip:

| Audio                      | Playback device          | Only enabled bus | Capture device     |
| -------------------------- | ------------------------ | ---------------- | ------------------ |
| Assistant output           | Voicemeeter Input (VAIO) | B1               | Voicemeeter Out B1 |
| Bridge output to assistant | Voicemeeter AUX Input    | B2               | Voicemeeter Out B2 |

Route the dedicated assistant browser to **Voicemeeter Input** and select **Voicemeeter Out B2** as its microphone. Keep Discord on physical microphone/headphones. Run `bun run doctor` to list numbered devices. Under **Settings → Bot Profiles → Audio**, enter Out B1's index at **From the agent** and AUX Input's index at **To the agent**, preferably WASAPI devices with stereo at 48 kHz. Indices can change after a reboot.

Complete the bot settings, check both routes manually, confirm consent, and run `bun run bridge`. The optional window requires Rust plus Visual Studio C++ Build Tools. There is **no automatic route verification on Windows**; its UI leaves this check unconfirmed. Follow the [Windows smoke test](release.md) before relying on it.
