# Handbuch

Alles, was über den [Schnellstart](../../README.de.md#schnellstart) hinausgeht. Die einzelnen Einstellungen erklärt [configuration.md](../configuration.md) (Englisch).

## Befehle

| Befehl                                | Was er tut                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `bun run app`                         | Öffnet das Fenster zum Starten, Stoppen und Zusehen                              |
| `bun run install-app`                 | Nimmt das Fenster ins App-Menü oder Startmenü auf, `--remove` entfernt es wieder |
| `bun run bridge --app claude-desktop` | Leitet Claude Desktop durch die Bridge (Linux)                                   |
| `bun run bridge --app chatgpt`        | Leitet die ChatGPT-App durch die Bridge (Linux)                                  |
| `bun run bridge --app APP`            | Leitet genauso jede andere laufende Audio-App durch die Bridge (Linux)           |
| `bun run bridge --list`               | Zeigt die aktiven Linux-Audio-Apps mit ihren IDs                                 |
| `bun run bridge`                      | Verbindet die eingestellten Audiogeräte, bis man stoppt                          |
| `bun run wait-for-message`            | Wartet auf eine [Direktnachricht an Claude](#direktnachrichten-an-claude)        |
| `bun run mcp-server`                  | [MCP-Server für Claude](#claude-über-mcp), wird von Claude selbst gestartet      |
| `bun run doctor`                      | Prüft Einstellungen, Programme, Audiogeräte und optional (`-- --app ID`) Streams |

Strg+C beendet jeden Befehl sauber. Es darf immer nur eine Bridge laufen. Die automatische Erkennung anderer Bridges gilt für die Linux-Anrufmodi; manuelle Bridges müssen selbst koordiniert werden.

**Mit `--app`** behandelt die Bridge alle Apps gleich: Sie wartet höchstens fünf Minuten, bis die App etwas abspielt oder aufnimmt, verbindet nur deren Ton und stellt am Ende alles wieder her. Sie endet, wenn die App seit einer Minute kein Mikrofon mehr nutzt, zum Beispiel nach dem Auflegen, außerdem bei jeder Änderung der Audiowege und spätestens nach zwei Stunden. Eine App, die nie ein Mikrofon nutzt, bleibt verbunden.

**Das Fenster** startet dieselben Befehle:

- **Leiste:** Jede App aus **Einstellungen → Apps** kann neben **Manuell** in der Leiste stehen. „Manuell“ verbindet jede laufende Linux-Audio-App, die du in der Liste **App** auswählst. Der Stift neben der Leiste legt fest, was dort in welcher Reihenfolge steht.
- **Wechseln:** Wählst du während eines Anrufs etwas anderes aus, läuft er weiter. Erst **Neu starten mit …** beendet ihn sauber und startet die neue Auswahl. Die Karte darunter zeigt die App und wie der Bot in Discord aussehen wird.
- **Einstellungen:** Unter **Profile** stehen Token, Sprachkanal, erlaubte Nutzer, Zustimmung und Audiogeräte, unter **Apps** Name und Bild je App. Erst **Speichern** übernimmt etwas. Bei mehreren Bot-Profilen lässt sich das Profil direkt über der Vorschaukarte auswählen.

Im Terminal zeigt `bun run bridge --list` die App-IDs, und `bun run bridge --app <id> [--profile <id>]` verbindet eine davon. Welche Audiostreams eine App gerade hat, zeigt `bun run doctor -- --app <id>`.

Wird das Fenster geschlossen oder stürzt es ab, beendet sich die Bridge und räumt auf. Unter Linux kann es stattdessen in den Tray schließen (**Einstellungen → Allgemein**), dann läuft ein Anruf weiter. Das Symbol im Tray ist rot, solange der Anruf stumm ist. Voreingestellt schaltet ein Klick stumm und ein Doppelklick öffnet oder schließt das Fenster. Dort lässt sich auch der Autostart einstellen. Wurde eine Sitzung hart abgebrochen, bietet das Fenster an, die Audioverbindungen wiederherzustellen; der nächste Anruf macht das von selbst.

## Schutzregeln

Die Bridge beendet sich lieber einmal zu viel, als Ton falsch weiterzugeben:

- **Zustimmung:** Ohne bestätigte Zustimmung startet nichts. Sie gilt je Profil und erst, wenn alle Teilnehmer der Weiterleitung an ChatGPT oder an Claude zugestimmt haben.
- **Teilnehmerliste:** Betritt jemand den Kanal, der nicht unter „Erlaubte Nutzer“ steht, verlässt der Bot ihn sofort. Mit „Ignorieren“ bleibt er und leitet solche Personen nur nicht weiter. Verlassen wird der Kanal weiterhin, wenn der Bot verschoben wird.
- **Audiowege (Linux):** Ton fließt erst, wenn die echten Verbindungen mehrmals hintereinander geprüft sind. Danach wird viermal je Sekunde nachgesehen. Leitet ein anderes Programm den Ton um oder spielt etwas hinein, ist Schluss. Hört eines nur mit, läuft der Anruf weiter: Fenster und Terminal nennen dann seinen Namen, damit du den anderen Bescheid geben kannst.
- **Kein Wiederverbinden:** Reißt die Verbindung ab, bleibt der Bot weg, bis jemand die Bridge neu startet.
- **Keine Inhalte:** Sprachanruf-Audio wird nicht gespeichert und liegt kurz im Arbeitsspeicher. DM-Befehle geben Nachrichtentexte aus; für die optionale lokale Transkription werden Audiodateien vorübergehend gespeichert und anschließend gelöscht. Bot-Tokens gehören nie in Protokolle.
- **Getrennte Einstellungen:** Die Einstellungen liegen außerhalb des Projekts und sind nur für dich lesbar. Umgebungsvariablen zählen nicht.

## Einrichtung

### Discord-Bot

1. Im [Discord Developer Portal](https://discord.com/developers/applications) je Assistent eine eigene App anlegen und unter „Bot“ den Token erzeugen. Der Token gehört nur in die Einstellungsdatei, nie in einen Chat. Bei Verdacht sofort erneuern. Niemals den Token eines Nutzerkontos verwenden.
2. Unter „Installation“ einen Guild Install mit dem Scope `bot` und nur diesen Rechten wählen: **View Channel, Connect, Speak**. Den Link öffnen und den Bot einladen. Administratorrechte braucht er nicht. Freiwillig ist der **Server Members Intent**: Damit stehen beim Hinzufügen alle Mitglieder zur Auswahl.
3. Einen normalen privaten Sprachkanal anlegen (keine Stage), den nur die vorgesehenen Konten und Bots sehen.
4. In Discord unter Einstellungen → Erweitert den Entwicklermodus einschalten. Danach lassen sich Server-, Kanal- und Benutzer-IDs per Rechtsklick kopieren.

### Einstellungen

Alles steht im Fenster unter **Einstellungen** und liegt in `~/.config/dot-voice-bridge/config.toml`. Die Felder sind dort erklärt; alle Werte der Datei beschreibt [configuration.md](../configuration.md) (Englisch).

Wie der Bot auf dem Server heißt und welches Bild er zeigt, steht für jede App unter `[mappings.apps.<id>]` in `config.toml` (oder in den Einstellungen unter **Apps**). Für den Namen braucht seine Rolle das Recht „Nickname ändern“. Ohne das Recht läuft der Anruf trotzdem, es erscheint nur ein Hinweis.

### Claude Desktop unter Linux

Nur für die App `claude-desktop`, nicht für den Browser. Die Audiogeräte `Claude_Desktop_Output` und `Claude_Desktop_Microphone` entstehen beim Start und verschwinden am Ende.

1. `bun run bridge --app claude-desktop` oder im Fenster die App `claude-desktop` starten.
2. In Claude Desktop einen Sprachanruf beginnen und Claude gegebenenfalls kurz antworten lassen, damit seine Stimme erkannt wird.

### ChatGPT-App unter Linux

1. In den Einstellungen als Tonsystem **PipeWire** wählen.
2. `bun run bridge --app chatgpt` oder im Fenster die App `chatgpt` starten und den Sprachanruf beginnen.

Die Geräte `Chatgpt_Output` und `Chatgpt_Microphone` legt die Bridge genauso nach der App-ID an wie bei jeder anderen App (z. B. `Firefox_Output`). Unter „Eigene“ kann man auch andere Namen wählen, `{name}` steht dabei für die App.

### ChatGPT im Browser unter Linux

Am einfachsten im Fenster „Manuell“ und in der Liste **App** den Browser wählen. Dann verbindet die Bridge den Ton selbst. Von Hand geht es mit **Keine (manuelles Audio-Routing)**:

1. Einmal je Anmeldung `bash scripts/linux-audio.sh setup` ausführen. Das legt `Dot_Output` und `Dot_Microphone` an; `cleanup` entfernt sie wieder.
2. ChatGPT in einem eigenen Browserfenster starten. In `pavucontrol` unter „Wiedergabe“ dessen Ton auf `Dot_Output` stellen und unter „Aufnahme“ dessen Mikrofon auf den Monitor von `Dot_Microphone`. Standardgeräte nicht ändern.
3. Den normalen Discord-Client auf dem echten Mikrofon und Kopfhörer lassen.

### Zwei Assistenten im selben Kanal

Jeder Rechner führt eine Bridge mit eigenem Bot aus. Beide Seiten tragen die ID des jeweils anderen Bots unter „Erlaubte Nutzer“ ein. Am besten erst mit einem Bot testen, dann mit beiden. Reden sich die Assistenten gegenseitig ins Wort, hilft die Bitte, nur zu antworten, wenn sie angesprochen werden.

### Neben OpenXLR und Nativecast

- In **OpenXLR** nur ChatGPT oder Claude auf „Not Managed“ stellen, wenn die App ihre Verbindung nicht behält.
- In **Nativecast** unter „Ganzes System ohne“ diese Quellen ausschließen: Discord, ChatGPT, Claude Desktop, `Discord Dot Voice Bridge`, `Claude_Desktop_Output`, `Claude_Desktop_Microphone`, `Chatgpt_Output`, `Chatgpt_Microphone` und die beiden Geräte jeder weiteren App, die du nutzt. Beim Weg über `scripts/linux-audio.sh` sind es `Dot_Output` und `Dot_Microphone`. Danach die Freigabe neu starten.

Steht im Fenster „Es hört mit: …“, hört das genannte Programm den Anruf, bei Nativecast also auch, wer die Übertragung sieht. Der Anruf läuft weiter. Alle im Anruf sollten das wissen, sonst die Quellen oben ausschließen.

### Windows

Unter Windows gibt es die manuelle Bridge, im Terminal und im Fenster. Gebraucht werden [Bun](https://bun.com) ab 1.5, Python 3 und [Voicemeeter Banana](https://vb-audio.com/Voicemeeter/banana.htm). Das Projekt gehört in einen Ordner mit kurzem Pfad, zum Beispiel `C:\agent-voice-bridge`: In tief verschachtelten Ordnern lädt wegen der Grenze von 260 Zeichen die Audiobibliothek nicht, und das Fenster lässt sich nicht bauen (`LNK1104`).

```powershell
bun install --frozen-lockfile
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
bun run doctor
```

In Voicemeeter Banana zwei getrennte Wege einrichten und auf beiden Strips alle anderen Tasten ausschalten:

| Ton                      | Ausgabegerät             | Taste      | Aufnahmegerät      |
| ------------------------ | ------------------------ | ---------- | ------------------ |
| ChatGPT spricht          | Voicemeeter Input (VAIO) | nur **B1** | Voicemeeter Out B1 |
| Bridge spielt Discord ab | Voicemeeter AUX Input    | nur **B2** | Voicemeeter Out B2 |

1. Im Windows-Lautstärkemixer den Browser mit ChatGPT auf `Voicemeeter Input` ausgeben lassen und dort als Mikrofon `Voicemeeter Out B2` wählen. Am besten einen eigenen Browser nur dafür nehmen.
2. `bun run doctor` zeigt die nutzbaren Audiogeräte mit Nummern. In den Audio-Einstellungen eintragen: bei **Vom Agenten** die Nummer von Out B1 und bei **Zum Agenten** die Nummer von AUX Input, möglichst die WASAPI-Variante. MME geht auch, DirectSound und WDM-KS nicht. Die Nummern können sich nach einem Neustart ändern. Voicemeeter muss laufen, sonst hören beide Seiten nur Stille.
3. Den normalen Discord-Client auf dem echten Mikrofon und Kopfhörer lassen.
4. `bun run bridge` ausführen. Für das Fenster (`bun run app`) zusätzlich [Rust](https://rustup.rs) mit den Visual Studio Build Tools installieren.

Die Prüfung der Audiowege während des Anrufs gibt es nur unter Linux. Unter Windows bitte vorher selbst kontrollieren, dass nur ChatGPT über B1 läuft.

## Dazwischensprechen

Alle Werte sind optional, in Klammern steht der Standard. Die klein geschriebenen stehen nur in `config.toml`.

- Ein laufender Beitrag des Assistenten wird nie abgeschnitten. Andere können nur seinen **Beginn** verzögern: Er wartet auf `floor_hold_ms` (350) Millisekunden Ruhe, aber höchstens `floor_max_wait_ms` (1200). `floor_enabled = false` schaltet das Warten ab.
- Satzpausen bis `floor_turn_ms` (900) gehören zum selben Beitrag.
- Geräusche unter etwa 100 Millisekunden werden nicht weitergegeben.
- Mit „Dem Agenten sagen, wer spricht“ wird ein neuer Name erst angesagt, wenn eine Stimme mit Tonhöhe zu hören ist. Atmen und Rauschen fallen samt Ansage weg, auch wenn sie laut sind. Lachen hat eine Tonhöhe und wird deshalb weiter angesagt.
- Um den Assistenten zu unterbrechen, braucht es `barge_in_ms` (400) Millisekunden Sprache innerhalb von etwa 1,2 Sekunden. Ein kurzes „ja“ stört ihn also nicht, „Stopp, warte mal“ kommt vollständig an.
- **Unterbrechen ab** (35) ist die Lautstärke, die es dafür braucht. Höher heißt: Leise Bemerkungen unterbrechen ihn nicht mehr. Bei Claude Desktop passt etwa 1000. Ist eine Unterbrechung erkannt, kommen auch ihre leiseren Wörter an.
- **Agent hörbar ab** (80) ist die Lautstärke, ab der die Ausgabe des Assistenten als Sprache zählt. Nur dann zeigt Discord den Bot als sprechend an.

Ob der Assistent beim Dazwischensprechen von selbst anhält, entscheidet weiterhin seine App.

## Stummschalten

Während eines Anrufs hat das Fenster den Knopf „Stummschalten“. Kurz klicken schaltet um, gedrückt halten gilt nur so lange. Solange er rot ist, kommt nichts von den Teilnehmern beim Assistenten an, auch nicht nachträglich. Rot wird er erst, wenn die Bridge es bestätigt hat. Ein Klick auf eine Person unter „Personen“ schaltet nur sie stumm, auch wenn sie den Kanal verlässt und wiederkommt. Den Assistenten hört man dabei weiter. Soll er selbst still sein, klickst du ihn unter „Agent“ an: Im Kanal hört ihn dann niemand, und was er währenddessen sagt, kommt nicht nachträglich. Er hört euch weiterhin. Ein Klick auf die Überschrift „Agent“ oder „Personen“ schaltet die ganze Gruppe stumm oder wieder laut; wer später dazukommt, ist davon nicht betroffen. Jeder neue Anruf beginnt ohne Stummschaltung.

## Claude über MCP

Mit dem MCP-Server benutzt jede Claude-Sitzung Discord direkt über Werkzeuge, ohne Befehle im Terminal. Einmal eintragen:

```bash
claude mcp add --scope user dot-voice-bridge -- "$(which bun)" ~/Projects/dot-voice-bridge-bun/src/commands/mcp-server.ts
```

| Werkzeug            | Was es tut                                                |
| ------------------- | --------------------------------------------------------- |
| `check_messages`    | Neue Direktnachrichten lesen                              |
| `wait_for_message`  | Auf die nächste warten, während Claude weiterarbeitet     |
| `send_status`       | Den Stand einer Aufgabe an den Absender melden            |
| `send_message`      | Jemandem, der Aufgaben geben darf, von sich aus schreiben |
| `start_voice_call`  | Den Sprachanruf in den Discord-Sprachkanal holen          |
| `voice_call_status` | Zeigen, ob der Anruf verbunden ist und wer dabei ist      |
| `stop_voice_call`   | Den Sprachkanal verlassen                                 |

**„Ich möchte dich in Discord haben“** genügt dann: Claude startet die Bridge, das Fenster öffnet sich, und man beginnt innerhalb von fünf Minuten den Sprachanruf in der App. Ein schon laufender Anruf wird sofort verbunden. Claude meldet, sobald der Bot verbunden ist oder warum nicht. Das gilt nur für den Nutzer in der Sitzung: Bittet jemand per Direktnachricht darum, muss er es dort erst bestätigen. Das Fenster muss dafür einmal mit `bun run app` gebaut worden sein, sonst läuft die Bridge unsichtbar. Der Anruf endet mit der Claude-Sitzung, die ihn gestartet hat.

Dabei gelten alle Schutzregeln weiter. Der MCP-Server verlangt Zustimmung in der Einstellungsdatei und ignoriert eine geerbte Einmalzustimmung. Tokens werden ausschließlich zur Anmeldung bei Discord verwendet.

Der Server nutzt zwei Erweiterungen von MCP: Lange Aufgaben laufen als [Task](https://modelcontextprotocol.io/extensions/tasks/overview) im Hintergrund, und der [Skill](../../skills/discord/SKILL.md) erklärt Claude den Ablauf und die Regeln. Das braucht [Claude Code ab 2.1.331](https://code.claude.com/docs/en/mcp). Andere Programme bekommen dieselben Werkzeuge, warten aber höchstens 50 Sekunden je Aufruf.

## Direktnachrichten an Claude

Claude kann Direktnachrichten an seinen Bot lesen und dem Absender einen Status schicken. Das braucht keinen Sprachanruf und stört keinen laufenden. Gelesen und geantwortet wird über [MCP](#claude-über-mcp). Zum stundenlangen Warten gibt es zusätzlich einen Befehl:

```bash
bun ~/Projects/dot-voice-bridge-bun/src/commands/wait-for-message.ts --timeout 60
```

- Gelesen werden nur Nachrichten der erlaubten Nutzer mit einem Namen. Jede kommt genau einmal als JSON-Zeile, auch wenn mehrere Claude-Sitzungen warten. Am besten wartet deshalb nur eine. Beim allerersten Abruf gilt alles vor der letzten Nachricht des Bots als erledigt.
- Der Befehl endet mit der ersten neuen Nachricht. Claude startet ihn im Hintergrund, wird dadurch geweckt und antwortet mit `send_status`.
- Sprachnachrichten stehen als `transcript` dabei. Das macht `handy` zusammen mit `ffmpeg` auf dem eigenen Rechner, die Audiodatei wird danach gelöscht. Andere Anhänge erscheinen nur mit Name, Typ, Größe und Link.
- `started` sowie `done` oder `failed` gehen je Nachricht nur einmal hinaus.

**Wer Claude Arbeit geben darf,** legst du im Fenster mit einem eigenen Schalter je Person fest. Er ist absichtlich getrennt: Wer im Sprachkanal erlaubt ist, darf noch keine Aufträge geben. Nachrichten von allen anderen tragen `mayAssignWork: false`, sind für Claude nur zur Kenntnis und bekommen keine Antwort. Auch ein erlaubter Auftrag ersetzt keine Freigabe des Nutzers: Veröffentlichen, Löschen, Zugangsdaten, geänderte Rechte, Nachrichten an Dritte und Sprachanrufe bestätigt er selbst in der Sitzung.

`.dm-state.json` enthält nur IDs und den gemeldeten Status, keine Texte.

## Aufbau

```text
src/
  commands/         die Befehle aus der Tabelle oben
  platform/         Plattform-Schnittstellen, Auswahl (index.ts) und shared/
    linux/          PipeWire-Routing, Linux-Audio, Anruf-Ablauf, .desktop-Menü & App-Katalog
    windows/        PortAudio/Voicemeeter-Audio, .lnk-Menü, Diagnose
  discord/          Bot, Teilnehmerprüfung, Empfang und Senden im Sprachkanal
  audio/            Ton mischen, Sprache erkennen, Regeln fürs Dazwischensprechen
  direct-messages/  Direktnachrichten lesen und beantworten
  mcp/              dasselbe und der Sprachanruf als Werkzeuge für Claude
  reporting/        Meldungen für Terminal und Fenster
  config/           Einstellungen lesen und prüfen
locales/            Texte auf Englisch und Deutsch
skills/             Anleitung für Claude, wird vom MCP-Server mitgeschickt
app/                das Fenster (Rust mit GPUI), Plattformschicht unter app/src/platform/
scripts/            Audiogeräte unter Linux, Audiohelfer für Windows
test/               Tests, gleich aufgeteilt wie src/ (inkl. Grenztest test/platform/boundaries.test.ts)
```

Guter Einstieg: [`voice-bridge.ts`](../../src/discord/voice-bridge.ts) verbindet Ton und Discord, [`app-mode.ts`](../../src/platform/linux/modes/app-mode.ts) beschreibt den Ablauf eines Anrufs.

Alle Teile melden sich über dieselben Ereignisse ([`events.ts`](../../src/reporting/events.ts)). Das Terminal zeigt sie als Text, das Fenster liest sie mit `--events` als JSON-Zeilen. Es enthält selbst keinen Audio- oder Discord-Code.

## Entwicklung

```bash
bun run verify                                      # Typen, Lint, Format und Tests
bun run test                                        # nur die Tests
cargo test --manifest-path app/Cargo.toml           # Tests des Fensters
```

Typprüfung, Lint und Formatierung sind in Bun eingebaut (`bun check`, `bun lint`, `bun fmt`). Deshalb dürfen Skripte in `package.json` nicht so heißen, sie würden die eingebauten Befehle verdecken.

Die Bilder des Fensters entstehen, ohne es zu öffnen, mit `cargo run --example screenshot -- ORDNER` im Ordner `app`.

## Stand

Version 0.3.0 ist eine vollständige Neufassung der Node-Version 0.2.0 in TypeScript für Bun.

**Geprüft:** alle Regeln mit automatischen Tests, die Tonmischung und die Erkennung der Audiowege zusätzlich mit Millionen zufälliger Fälle gegen die alte Version, die ganze Bridge gegen einen nachgebildeten Discord-Server auf dem eigenen Rechner, das Lesen und Senden von Direktnachrichten mit dem echten Bot, das Wecken einer wartenden Claude-Sitzung durch eine echte Nachricht (nach zehn Minuten Warten) und die Verbindung von Claude Code zum MCP-Server.

**Mit einem echten Anruf geprüft** (Claude Desktop unter Linux, zwei Teilnehmer, gut elf Minuten, noch mit der früheren Routing-Variante): verschlüsselter Ton in beide Richtungen, getrennte Sprecher und Zurückstellen der Audiowege danach.

**Noch nicht geprüft:** ein echter Anruf mit ChatGPT, Warten auf Direktnachrichten über viele Stunden, Tasks und Skill in einer offenen Claude-Code-Sitzung (vor allem, ob `wait_for_message` eine untätige Sitzung weckt), die Wirkung von „Unterbrechen ab“ im Gespräch und alles unter Windows. Das Empfangen von Sprache ist bei Discord außerdem nicht offiziell dokumentiert und kann sich ändern.

**Umstieg von der alten Version:** Nie beide Versionen gleichzeitig mit demselben Bot verwenden. Die neue erkennt eine laufende alte Bridge und startet dann nicht, umgekehrt geht das nicht. Bei den Direktnachrichten zuerst das alte `wait` beenden, dann `.dm-state.json` in diesen Ordner kopieren. Sonst kommen Nachrichten doppelt an.
