<p align="center"><a href="README.md">English</a> | <b>Deutsch</b></p>

<p align="center"><img src="app/assets/icon/app.svg" alt="" width="96"></p>

<h1 align="center">Agent Voice Bridge</h1>

<p align="center">Holt deinen Sprachanruf mit ChatGPT oder Claude in einen privaten Discord-Sprachkanal.</p>

<p align="center">
  <a href="#schnellstart">Schnellstart</a> ·
  <a href="docs/de/guide.md">Handbuch</a> ·
  <a href="docs/configuration.md">Einstellungen</a> ·
  <a href="docs/de/guide.md#claude-über-mcp">MCP</a> ·
  <a href="docs/platforms.md">Plattformen</a> ·
  <a href="CHANGELOG.md">Änderungen</a>
</p>

<p align="center"><img src="docs/de/window.png" alt="Das Fenster während eines Anrufs" width="360"></p>

Alle sprechen mit ihrem normalen Discord-Konto, der Assistent nimmt über deinen eigenen Bot teil. Die Bridge läuft auf deinem Rechner und nutzt den Sprachanruf der App des Assistenten. Einen API-Schlüssel braucht sie deshalb nicht.

## Funktionen

- **Claude und ChatGPT:** Findet den Sprachanruf der Desktop-App von selbst und stellt danach alle Audioverbindungen wieder her.
- **Jede andere App:** Leitet den Ton jeder laufenden Linux-Audio-App in den Kanal.
- **Stummschalten:** Alle, einzelne Personen oder den Assistenten, mit einem Klick.
- **Wer spricht:** Sagt dem Assistenten auf Wunsch den Namen der Person.
- **Direktnachrichten:** Claude kann Nachrichten an seinen Bot über [MCP](docs/de/guide.md#claude-über-mcp) lesen und beantworten.
- **Vorsichtig mit Ton:** Startet nur mit Zustimmung aller, leitet nur erlaubte Personen weiter zeigt, welche anderen Programme mithören, und stoppt, wenn fremder Ton hineingerät. Anrufe werden nicht aufgenommen.

## Voraussetzungen

- **Linux** mit PipeWire und `pipewire-pulse`; [Windows](docs/de/guide.md#windows) ist experimentell
- [Bun](https://bun.com) ab 1.5
- [Rust](https://rustup.rs) und einige [Systembibliotheken](CONTRIBUTING.md), um das Fenster zu bauen
- Ein eigener Discord-Bot, siehe [unten](#discord-einrichten)
- Optional: `espeak-ng` und `ffmpeg`, um Namen anzusagen

Die [Plattformübersicht](docs/platforms.md) zeigt, was es gibt und was schon getestet ist.

## Schnellstart

### Mit einem KI-Agenten

Kopiere das in einen Agenten, der auf deinem Rechner Befehle ausführen kann, zum Beispiel Claude Code. Er kümmert sich um den Rest und fragt dich, wenn er etwas braucht.

```text
Richte Agent Voice Bridge für mich auf diesem Rechner ein:
https://github.com/Johannes7k75/agent-voice-bridge

1. Klone das Repository, falls wir nicht schon darin sind.
2. Lies darin docs/ai-setup.md und folge der Anleitung Schritt für Schritt,
   auch ihren Regeln.
3. Erledige alles, was du selbst kannst. Frag mich, bevor du Systempakete oder
   Treiber installierst oder meine Audiogeräte änderst.
4. Führe mich durch das, was nur ich tun kann: den Discord-Bot anlegen, seinen
   Token in der App eintragen und bestätigen, dass alle im Kanal zugestimmt
   haben. Frag mich nie hier im Chat nach dem Token.
5. Teste am Ende alles mit mir und erkläre mir, wie ich die App starte und
   stoppe.
```

### Von Hand

```bash
git clone https://github.com/Johannes7k75/agent-voice-bridge.git
cd agent-voice-bridge
bun install --frozen-lockfile
bun run app
```

1. **Einstellungen** öffnen und Bot-Token, Sprachkanal und erlaubte Nutzer eintragen. Die Sprache stellst du unter **Settings → General** um.
2. Die Zustimmung bestätigen, sobald alle einverstanden sind.
3. Oben **Claude** oder **ChatGPT** wählen und **Starten** drücken.
4. Innerhalb von fünf Minuten in der Desktop-App des Assistenten einen Sprachanruf beginnen.

Mit `bun run install-app` findest du das Fenster danach auch im App-Menü oder im Windows-Startmenü.

Ohne Fenster geht es mit den [Befehlen](docs/de/guide.md#befehle) im Terminal.

## Discord einrichten

1. Im [Discord Developer Portal](https://discord.com/developers/applications) eine App anlegen und ihren **Bot**-Token erzeugen. Niemals den Token eines Nutzerkontos verwenden und nie einen Token in einen Chat kopieren.
2. Den Bot mit dem Scope `bot` und den Rechten **View Channel**, **Connect** und **Speak** einladen.
3. Einen privaten Sprachkanal verwenden, keine Stage.
4. Um IDs zu kopieren, in Discord unter „Erweitert“ den **Entwicklermodus** einschalten.

Zwei Rechte sind freiwillig: Mit **Nickname ändern** kann der Bot den Namen des Assistenten annehmen, und mit dem **Server Members Intent** zeigt die App beim Hinzufügen erlaubter Nutzer alle auf dem Server an.

## Dokumentation

Das Handbuch gibt es auf Deutsch, die übrigen Anleitungen auf Englisch.

| Anleitung                              | Inhalt                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------- |
| [Handbuch](docs/de/guide.md)           | Befehle, Fenster, Stummschalten, Browser, Windows, MCP, Direktnachrichten |
| [Einstellungen](docs/configuration.md) | Alle Einstellungen, die Einstellungsdatei und Variablen                   |
| [Plattformen](docs/platforms.md)       | Was wo läuft und welche Programme es braucht                              |
| [Sprachen](docs/localization.md)       | Sprachen und Übersetzungen                                                |
| [Mitentwickeln](CONTRIBUTING.md)       | Aufbau, Tests und Bauen                                                   |
| [Release-Checkliste](docs/release.md)  | Was noch zu testen ist                                                    |

## Datenschutz

Der Ton geht an Discord und an den Dienst des gewählten Assistenten; nur die Bridge selbst läuft lokal. Gib `config.toml` und `.dm-state.json` nie weiter.

Dies ist ein unabhängiges Projekt und keine offizielle Integration von Discord, OpenAI oder Anthropic.

## Lizenz

[MIT](LICENSE) © 2026 Johannes7k75
