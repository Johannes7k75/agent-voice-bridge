# Dot Voice Bridge

Bringt die Sprachanrufe von **ChatGPT** und **Claude** in einen privaten **Discord-Sprachkanal**. Menschen sprechen ganz normal mit ihrem Discord-Konto, der Assistent nimmt als Bot teil. Alles läuft auf dem eigenen Rechner: kein API-Schlüssel, keine Änderung an den Apps, keine Aufnahmen.

<img src="docs/window.png" alt="Das Fenster während eines Anrufs" width="360">

```text
Stimme des Assistenten ─→ virtuelles Gerät ─→ Bridge ─→ Bot ─→ Discord
Mikrofon des Assistenten ←─ virtuelles Gerät ←─ Bridge ←─ alle anderen im Kanal
```

Der Assistent hört alle freigegebenen Personen, aber nie sich selbst.

## Schnellstart (Linux)

Gebraucht werden [Bun](https://bun.com) ab 1.5, PipeWire mit `pipewire-pulse` und für Namensansagen `espeak-ng` und `ffmpeg`. Das Fenster braucht zum Bauen zusätzlich [Rust](https://rustup.rs).

```bash
bun install
cp .env.claude.example .env.claude   # für Claude
cp .env.example .env                 # für ChatGPT
chmod 600 .env .env.claude
bun run doctor                       # zeigt, ob noch etwas fehlt
```

Danach die Einstellungen ausfüllen, siehe [Einrichtung](#einrichtung), und starten:

```bash
bun run app                          # Fenster
bun run claude-mode                  # oder direkt im Terminal
```

## Befehle

| Befehl                 | Was er tut                                                                        |
| ---------------------- | --------------------------------------------------------------------------------- |
| `bun run app`          | Öffnet das Fenster zum Starten, Stoppen und Zusehen                               |
| `bun run claude-mode`  | Begleitet einen Sprachanruf in Claude Desktop (Linux)                             |
| `bun run discord-mode` | Begleitet einen Sprachanruf in der ChatGPT-App (Linux)                            |
| `bun run start`        | Verbindet die in `.env` eingestellten Audiogeräte, bis man stoppt                 |
| `bun run claude-probe` | Zeigt nur, ob ein Claude-Anruf erkannt wird                                       |
| `bun run claude-dm …`  | [Direktnachrichten an Claude](#direktnachrichten-an-claude) lesen und beantworten |
| `bun run mcp-server`   | [MCP-Server für Claude](#claude-über-mcp), wird von Claude selbst gestartet       |
| `bun run doctor`       | Prüft Einstellungen, Programme und Audiogeräte                                    |

Strg+C beendet jeden Befehl sauber. Es darf immer nur eine Bridge laufen.

**Die beiden Modi** warten höchstens fünf Minuten auf einen eindeutigen Anruf, verbinden nur dessen Ton mit der Bridge und stellen am Ende alles wieder her. Sie enden beim Auflegen, bei jeder Änderung der Audiowege und spätestens nach zwei Stunden.

**Das Fenster** startet dieselben Befehle. Wird es geschlossen oder stürzt es ab, beendet sich die Bridge und räumt auf.

## Schutzregeln

Die Bridge beendet sich lieber einmal zu viel, als Ton falsch weiterzugeben:

- **Zustimmung:** Ohne `CONSENT_CONFIRMED=yes` startet nichts. Der Eintrag gilt je Assistent und erst, wenn alle Teilnehmer der Weiterleitung an ChatGPT oder an Claude zugestimmt haben.
- **Teilnehmerliste:** Betritt jemand den Kanal, der nicht in `ALLOWED_USER_IDS` steht, verlässt der Bot ihn sofort. Dasselbe gilt, wenn der Bot verschoben wird.
- **Audiowege (Linux):** Ton fließt erst, wenn die echten Verbindungen mehrmals hintereinander geprüft sind. Danach wird viermal je Sekunde nachgesehen. Greift ein anderes Programm den Ton ab oder leitet ihn um, ist Schluss.
- **Kein Wiederverbinden:** Reißt die Verbindung ab, bleibt der Bot weg, bis jemand die Bridge neu startet.
- **Keine Inhalte:** Gesprochenes, Nachrichtentexte und Tokens stehen nie in Ausgaben oder Dateien. Ton liegt nur kurz im Arbeitsspeicher.
- **Getrennte Einstellungen:** Jeder Assistent liest ausschließlich seine eigene Datei. Umgebungsvariablen zählen nicht. Einzige Ausnahme: `CLAUDE_CALL_CONSENT=yes` bestätigt die Zustimmung für genau einen Claude-Anruf.

## Einrichtung

### Discord-Bot

1. Im [Discord Developer Portal](https://discord.com/developers/applications) je Assistent eine eigene App anlegen und unter „Bot“ den Token erzeugen. Der Token gehört nur in die Einstellungsdatei, nie in einen Chat. Bei Verdacht sofort erneuern. Niemals den Token eines Nutzerkontos verwenden.
2. Unter „Installation“ einen Guild Install mit dem Scope `bot` und nur diesen Rechten wählen: **View Channel, Connect, Speak**. Den Link öffnen und den Bot einladen. Administratorrechte und Privileged Intents braucht er nicht.
3. Einen normalen privaten Sprachkanal anlegen (keine Stage), den nur die vorgesehenen Konten und Bots sehen.
4. In Discord unter Einstellungen → Erweitert den Entwicklermodus einschalten. Danach lassen sich Server-, Kanal- und Benutzer-IDs per Rechtsklick kopieren.

### Einstellungen

ChatGPT nutzt `.env`, Claude nutzt `.env.claude`.

| Eintrag                                  | Bedeutung                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `DISCORD_BOT_TOKEN`                      | Token des eigenen Bots                                                                                                |
| `DISCORD_GUILD_ID`, `DISCORD_CHANNEL_ID` | Server und Sprachkanal                                                                                                |
| `ALLOWED_USER_IDS`                       | Alle erlaubten Menschen und anderen Bots, mit Komma getrennt                                                          |
| `CONSENT_CONFIRMED`                      | `yes`, sobald alle zugestimmt haben                                                                                   |
| `AUDIO_BACKEND`                          | `pipewire` (für beide Modi nötig), `pulse` oder `windows`                                                             |
| `CAPTURE_DEVICE`, `PLAYBACK_DEVICE`      | Audiogeräte; die Vorlagen enthalten die passenden für Linux                                                           |
| `SPEAKER_LABELS`                         | Namen als `ID:Name`, mit Komma getrennt                                                                               |
| `SPEAKER_TAGS`                           | `yes`: Der Assistent hört vor jedem Sprecherwechsel den Namen. Die Ansage entsteht offline und geht nicht an Discord. |
| `DM_TASK_USER_IDS`                       | Wer Claude per Direktnachricht Arbeit geben darf                                                                      |

Im Claude-Modus nennt sich der Bot auf dem Server „Claude“ und zeigt das Symbol von Claude Desktop, sofern es installiert ist. Mit ChatGPT sieht er wieder aus wie sein Account. Für den Namen braucht seine Rolle das Recht „Nickname ändern“. Ohne das Recht läuft der Anruf trotzdem, es erscheint nur ein Hinweis.

### Claude Desktop unter Linux

Nur für die App `claude-desktop`, nicht für den Browser. Die Audiogeräte `Claude_Output` und `Claude_Microphone` entstehen beim Start und verschwinden am Ende.

1. `bun run claude-mode` oder im Fenster „Claude“ starten.
2. In Claude Desktop einen Sprachanruf beginnen und Claude gegebenenfalls kurz antworten lassen, damit seine Stimme erkannt wird.

### ChatGPT-App unter Linux

1. In `.env` `AUDIO_BACKEND=pipewire` setzen.
2. `bun run discord-mode` oder im Fenster „ChatGPT“ starten und den Sprachanruf beginnen.

Die Geräte `Dot_Output` und `Dot_Microphone` legt die Bridge für den Anruf selbst an, falls sie fehlen. Findet sie keinen Anruf, obwohl ChatGPT Ton abspielt, steht im Verlauf, was fehlt.

### ChatGPT im Browser unter Linux

Hier ordnet man den Ton selbst zu, die Bridge läuft mit `bun run start` oder im Fenster unter „Manuell“.

1. Einmal je Anmeldung `bash scripts/linux-audio.sh setup` ausführen. Das legt `Dot_Output` und `Dot_Microphone` an; `cleanup` entfernt sie wieder.
2. ChatGPT in einem eigenen Browserfenster starten. In `pavucontrol` unter „Wiedergabe“ dessen Ton auf `Dot_Output` stellen und unter „Aufnahme“ dessen Mikrofon auf den Monitor von `Dot_Microphone`. Standardgeräte nicht ändern.
3. Den normalen Discord-Client auf dem echten Mikrofon und Kopfhörer lassen.

### Zwei Assistenten im selben Kanal

Jeder Rechner führt eine Bridge mit eigenem Bot aus. Beide Seiten tragen die ID des jeweils anderen Bots in `ALLOWED_USER_IDS` ein. Am besten erst mit einem Bot testen, dann mit beiden. Reden sich die Assistenten gegenseitig ins Wort, hilft die Bitte, nur zu antworten, wenn sie angesprochen werden.

### Neben OpenXLR und Nativecast

- In **OpenXLR** nur ChatGPT oder Claude auf „Not Managed“ stellen, wenn die App ihre Verbindung nicht behält.
- In **Nativecast** unter „Ganzes System ohne“ diese Quellen ausschließen: Discord, ChatGPT, Claude Desktop, `Discord Dot Voice Bridge`, `Dot_Output`, `Dot_Microphone`, `Claude_Output`, `Claude_Microphone`. Danach die Freigabe neu starten.

Meldet die Bridge einen zusätzlichen Abgriff, bitte die Freigabe ändern und nicht die Prüfung.

### Windows

Unter Windows gibt es die manuelle Bridge, im Terminal und im Fenster. Gebraucht werden [Bun](https://bun.com) ab 1.5, Python 3 und [Voicemeeter Banana](https://vb-audio.com/Voicemeeter/banana.htm).

```powershell
bun install
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
bun run doctor
```

In Voicemeeter Banana zwei getrennte Wege einrichten und auf beiden Strips alle anderen Tasten ausschalten:

| Ton                      | Ausgabegerät             | Taste      | Aufnahmegerät      |
| ------------------------ | ------------------------ | ---------- | ------------------ |
| ChatGPT spricht          | Voicemeeter Input (VAIO) | nur **B1** | Voicemeeter Out B1 |
| Bridge spielt Discord ab | Voicemeeter AUX Input    | nur **B2** | Voicemeeter Out B2 |

1. Im Windows-Lautstärkemixer den Browser mit ChatGPT auf `Voicemeeter Input` ausgeben lassen und dort als Mikrofon `Voicemeeter Out B2` wählen. Am besten einen eigenen Browser nur dafür nehmen.
2. `bun run doctor` zeigt die Audiogeräte mit Nummern. In `.env` eintragen: `AUDIO_BACKEND=windows`, `CAPTURE_DEVICE` mit der Nummer von Out B1 und `PLAYBACK_DEVICE` mit der Nummer von AUX Input, möglichst die WASAPI-Variante mit zwei Kanälen und 48 kHz. Die Nummern können sich nach einem Neustart ändern.
3. Den normalen Discord-Client auf dem echten Mikrofon und Kopfhörer lassen.
4. `bun run start` ausführen. Für das Fenster (`bun run app`) zusätzlich [Rust](https://rustup.rs) mit den Visual Studio Build Tools installieren.

Die Prüfung der Audiowege während des Anrufs gibt es nur unter Linux. Unter Windows bitte vorher selbst kontrollieren, dass nur ChatGPT über B1 läuft. [PROMPT-WINDOWS.md](PROMPT-WINDOWS.md) enthält einen fertigen Auftrag, mit dem ein Assistent beim Einrichten hilft.

## Dazwischensprechen

Alle Werte sind optional, in Klammern steht der Standard.

- Ein laufender Beitrag des Assistenten wird nie abgeschnitten. Andere können nur seinen **Beginn** verzögern: Er wartet auf `FLOOR_HOLD_MS` (350) Millisekunden Ruhe, aber höchstens `FLOOR_MAX_WAIT_MS` (1200). `FLOOR_ENABLED=no` schaltet das Warten ab.
- Satzpausen bis `FLOOR_TURN_MS` (900) gehören zum selben Beitrag.
- Geräusche unter etwa 100 Millisekunden werden nicht weitergegeben.
- Mit `SPEAKER_TAGS=yes` wird ein neuer Name erst angesagt, wenn eine Stimme mit Tonhöhe zu hören ist. Atmen und Rauschen fallen samt Ansage weg, auch wenn sie laut sind. Lachen hat eine Tonhöhe und wird deshalb weiter angesagt.
- Um den Assistenten zu unterbrechen, braucht es `BARGE_IN_MS` (400) Millisekunden Sprache innerhalb von etwa 1,2 Sekunden. Ein kurzes „ja“ stört ihn also nicht, „Stopp, warte mal“ kommt vollständig an.
- `BARGE_IN_RMS` (35) ist die Lautstärke, die es dafür braucht. Höher heißt: Leise Bemerkungen unterbrechen ihn nicht mehr. Im Claude-Modus passt etwa 1000. Ist eine Unterbrechung erkannt, kommen auch ihre leiseren Wörter an.
- `DOT_VAD_RMS` (80) ist die Lautstärke, ab der die Ausgabe des Assistenten als Sprache zählt. Nur dann zeigt Discord den Bot als sprechend an.

Ob der Assistent beim Dazwischensprechen von selbst anhält, entscheidet weiterhin seine App.

## Stummschalten

Während eines Anrufs hat das Fenster den Knopf „Stummschalten“. Kurz klicken schaltet um, gedrückt halten gilt nur so lange. Solange er rot ist, kommt nichts von den Teilnehmern beim Assistenten an, auch nicht nachträglich. Rot wird er erst, wenn die Bridge es bestätigt hat. Ein Klick auf eine Person unter „Stimmen“ schaltet nur sie stumm, auch wenn sie den Kanal verlässt und wiederkommt. Den Assistenten hört man weiter, und jeder neue Anruf beginnt ohne Stummschaltung.

## Claude über MCP

Mit dem MCP-Server benutzt jede Claude-Sitzung Discord direkt über Werkzeuge, ohne Befehle im Terminal. Einmal eintragen:

```bash
claude mcp add --scope user dot-voice-bridge -- "$(which bun)" ~/Projects/dot-voice-bridge-bun/src/commands/mcp-server.ts
```

| Werkzeug            | Was es tut                                             |
| ------------------- | ------------------------------------------------------ |
| `check_messages`    | Neue Direktnachrichten lesen                           |
| `wait_for_message`  | Auf die nächste warten, während Claude weiterarbeitet  |
| `send_status`       | Den Stand einer Aufgabe an den Absender melden         |
| `send_message`      | Jemandem aus `DM_TASK_USER_IDS` von sich aus schreiben |
| `start_voice_call`  | Den Sprachanruf in den Discord-Sprachkanal holen       |
| `voice_call_status` | Zeigen, ob der Anruf verbunden ist und wer dabei ist   |
| `stop_voice_call`   | Den Sprachkanal verlassen                              |

**„Ich möchte dich in Discord haben“** genügt dann: Claude startet die Bridge, das Fenster öffnet sich, und man beginnt innerhalb von fünf Minuten den Sprachanruf in der App. Ein schon laufender Anruf wird sofort verbunden. Claude meldet, sobald der Bot verbunden ist oder warum nicht. Das gilt nur für den Nutzer in der Sitzung: Bittet jemand per Direktnachricht darum, muss er es dort erst bestätigen. Das Fenster muss dafür einmal mit `bun run app` gebaut worden sein, sonst läuft die Bridge unsichtbar. Der Anruf endet mit der Claude-Sitzung, die ihn gestartet hat.

Dabei gelten alle Schutzregeln weiter. Die Zustimmung kann nur in der Einstellungsdatei stehen, der Server bietet keinen Weg daran vorbei, und die Tokens verlassen ihn nie.

Der Server nutzt zwei Erweiterungen von MCP: Lange Aufgaben laufen als [Task](https://modelcontextprotocol.io/extensions/tasks/overview) im Hintergrund, und der [Skill](skills/discord/SKILL.md) erklärt Claude den Ablauf und die Regeln. Das braucht [Claude Code ab 2.1.331](https://code.claude.com/docs/en/mcp). Andere Programme bekommen dieselben Werkzeuge, warten aber höchstens 50 Sekunden je Aufruf.

## Direktnachrichten an Claude

Claude kann Direktnachrichten an seinen Bot lesen und dem Absender einen Status schicken. Das braucht keinen Sprachanruf und stört keinen laufenden. Das geht über [MCP](#claude-über-mcp) oder mit einem Befehl aus jedem Ordner:

```bash
DM=~/Projects/dot-voice-bridge-bun/src/commands/claude-dm.ts
bun $DM check                                # neue Nachrichten ausgeben
bun $DM wait --timeout 60                    # höchstens 60 Minuten auf eine warten
bun $DM status ID started                    # „Ich arbeite jetzt dran.“
bun $DM status ID update "Die Tests laufen." # Zwischenstand oder Rückfrage
bun $DM status ID done "Der Plan steht."     # „Fertig. Der Plan steht.“
bun $DM status ID failed "Der Build bricht." # „Hat nicht geklappt. Der Build bricht.“
```

- Gelesen werden nur Nachrichten der Personen aus `SPEAKER_LABELS`. Jede kommt genau einmal als JSON-Zeile, auch wenn mehrere Claude-Sitzungen warten. Am besten wartet deshalb nur eine. Beim allerersten Abruf gilt alles vor der letzten Nachricht des Bots als erledigt.
- `wait` endet mit der ersten neuen Nachricht. Claude startet es im Hintergrund und wird dadurch geweckt. Für stundenlanges Warten ist das der erprobte Weg.
- Sprachnachrichten stehen als `transcript` dabei. Das macht `handy` zusammen mit `ffmpeg` auf dem eigenen Rechner, die Audiodatei wird danach gelöscht. Andere Anhänge erscheinen nur mit Name, Typ, Größe und Link.
- `started` sowie `done` oder `failed` gehen je Nachricht nur einmal hinaus.

**Wer Claude Arbeit geben darf,** steht mit seiner ID in `DM_TASK_USER_IDS`. Diese Liste ist absichtlich eine eigene: Wer im Sprachkanal erlaubt ist, darf noch keine Aufträge geben. Nachrichten von allen anderen tragen `mayAssignWork: false`, sind für Claude nur zur Kenntnis und bekommen keine Antwort. Auch ein Auftrag von der Liste ersetzt keine Freigabe des Nutzers: Veröffentlichen, Löschen, Zugangsdaten, geänderte Rechte, Nachrichten an Dritte und Sprachanrufe bestätigt er selbst in der Sitzung.

`.dm-state.json` enthält nur IDs und den gemeldeten Status, keine Texte.

## Aufbau

```text
src/
  commands/         die Befehle aus der Tabelle oben
  modes/            Ablauf eines Anrufs: warten, verbinden, überwachen, zurückstellen
  discord/          Bot, Teilnehmerprüfung, Empfang und Senden im Sprachkanal
  audio/            Ton mischen, Sprache erkennen, Regeln fürs Dazwischensprechen
  devices/          Aufnahme und Wiedergabe über PipeWire, PulseAudio oder Windows
  pipewire/         Audiowege von ChatGPT und Claude finden, planen und prüfen
  direct-messages/  Direktnachrichten lesen und beantworten
  mcp/              dasselbe und der Sprachanruf als Werkzeuge für Claude
  reporting/        Meldungen für Terminal und Fenster
  config/           Einstellungen lesen und prüfen
skills/             Anleitung für Claude, wird vom MCP-Server mitgeschickt
app/                das Fenster (Rust mit GPUI)
scripts/            Audiogeräte unter Linux, Audiohelfer für Windows
test/               Tests, gleich aufgeteilt wie src/
```

Guter Einstieg: [`voice-bridge.ts`](src/discord/voice-bridge.ts) verbindet Ton und Discord, [`call-mode.ts`](src/modes/call-mode.ts) beschreibt den Ablauf eines Anrufs.

Alle Teile melden sich über dieselben Ereignisse ([`events.ts`](src/reporting/events.ts)). Das Terminal zeigt sie als Text, das Fenster liest sie mit `--events` als JSON-Zeilen. Es enthält selbst keinen Audio- oder Discord-Code.

## Entwicklung

```bash
bun run verify                                      # Typen, Lint, Format und Tests
bun run test                                        # nur die Tests
cargo test --manifest-path app/Cargo.toml           # Tests des Fensters
```

Typprüfung, Lint und Formatierung sind in Bun eingebaut (`bun check`, `bun lint`, `bun fmt`). Deshalb dürfen Skripte in `package.json` nicht so heißen, sie würden die eingebauten Befehle verdecken.

Das Bild oben entsteht ohne sichtbares Fenster mit `cargo run --example screenshot -- ORDNER` im Ordner `app`.

## Stand

Version 0.3.0 ist eine vollständige Neufassung der Node-Version 0.2.0 in TypeScript für Bun.

**Geprüft:** alle Regeln mit automatischen Tests, die Tonmischung und die Erkennung der Audiowege zusätzlich mit Millionen zufälliger Fälle gegen die alte Version, die ganze Bridge gegen einen nachgebildeten Discord-Server auf dem eigenen Rechner, das Lesen und Senden von Direktnachrichten mit dem echten Bot, das Wecken einer wartenden Claude-Sitzung durch eine echte Nachricht (nach zehn Minuten Warten) und die Verbindung von Claude Code zum MCP-Server.

**Mit einem echten Anruf geprüft** (Claude-Modus unter Linux, zwei Teilnehmer, gut elf Minuten): verschlüsselter Ton in beide Richtungen, getrennte Sprecher, Abbruch bei einer Audiofreigabe, die Claude mit abgreift, und Zurückstellen der Audiowege danach.

**Noch nicht geprüft:** ein echter Anruf mit ChatGPT, Warten auf Direktnachrichten über viele Stunden, Tasks und Skill in einer offenen Claude-Code-Sitzung (vor allem, ob `wait_for_message` eine untätige Sitzung weckt), die Wirkung von `BARGE_IN_RMS` im Gespräch und alles unter Windows. Das Empfangen von Sprache ist bei Discord außerdem nicht offiziell dokumentiert und kann sich ändern.

**Umstieg von der alten Version:** Nie beide Versionen gleichzeitig mit demselben Bot verwenden. Die neue erkennt eine laufende alte Bridge und startet dann nicht, umgekehrt geht das nicht. Bei den Direktnachrichten zuerst das alte `wait` beenden, dann `.dm-state.json` in diesen Ordner kopieren. Sonst kommen Nachrichten doppelt an.
