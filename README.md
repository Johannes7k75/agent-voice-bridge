# Dot Voice Bridge 0.2.0 — Discord-Prototyp

Ziel: zwei Menschen und ihre vorhandenen ChatGPT-Dots als vier sichtbare Teilnehmer in **einem privaten Discord-Sprachkanal**. Beide Menschen sprechen wie gewohnt über ihr eigenes Discord-Konto. Die beiden Dots laufen in ihren normalen ChatGPT-Sprachsitzungen; je ein lokaler Bot übersetzt zwischen den virtuellen Audiogeräten und Discord. Kein zusätzlicher OpenAI-API-Key, keine Benutzerkonto-Automatisierung und keine Änderung an ChatGPT.

**Status:** Prototyp. PCM-Pufferung, Mix-minus, Teilnehmerfilter, Opus und installierte DAVE-Abhängigkeit wurden mit synthetischen Testdaten geprüft. Noch kein echter Discord-Call mit zwei Bot-Tokens, kein tatsächliches Windows-Audiogerät und kein Dot-Voice-End-to-End-Test. Discords Voice-Receive-Schnittstelle ist nicht offiziell stabil dokumentiert; auch DAVE-Sitzungswechsel können in Bibliotheken Probleme verursachen. Die Bridge verwendet `@discordjs/voice 0.19.2` mit DAVE (`@snazzah/davey`), da normale Discord-Voice-Channels seit März 2026 verschlüsselt sein müssen. Sie versucht nicht, Verschlüsselung zu umgehen. Die Dots können sich gegenseitig unterbrechen; die normale ChatGPT-Spracherkennung und Turn-Taking bleiben unverändert. Kein Dauerbetrieb garantiert.

## 1. Architektur

```text
 Mensch A ── normaler Discord-Client ─┐
 Mensch B ── normaler Discord-Client ─┼─ gemeinsamer privater Discord-Kanal
 Bot Miča ───────────────────────────┤
 Bot Kollege-Dot ─────────────────────┘

 Pro Rechner (zwei getrennte lokale Audiopfade):
 Dot-Ausgabe → virtuelles Gerät A → Bridge-Capture → eigener Bot
 Discord (alle anderen freigegebenen Teilnehmer) → Bridge-Mix →
 virtuelles Gerät B → Dot-Mikrofon
```

Jeder Rechner führt genau **eine** Bridge mit **seinem** Bot-Token aus. Beide Bridges benutzen denselben Git-/ZIP-Code. Die Audio-Geräte A/B dürfen nicht miteinander gekoppelt werden. Der normale Discord-Client bleibt auf dem echten Mikrofon und Kopfhörer; die Dot-Sitzung läuft vorzugsweise in einem separaten Browser/Browserprofil. So dürft ihr alle vier sprechen und hören. Kopfhörer verhindern akustische Rückkopplung.

## 2. Zustimmung, Kosten und Zugang

Discord-Audio wird live an die jeweilige ChatGPT-Sprachsitzung weitergegeben. Nutzt einen eigenen, privaten Voice-Channel, nur für die zwei nachweislich einwilligenden Menschen und zwei Bots. Kein Audio von anderen Personen ohne ausdrückliche Zustimmung weiterleiten. Discord und ChatGPT verarbeiten Audio nach ihren eigenen Bedingungen; die Bridge speichert kein Gesprächsaudio, hat kein Telemetrie-Modul und schreibt keine Gesprächsinhalte oder Tokens in Logs. Sie puffert kurz im RAM. Die Bridge stoppt, wenn nicht freigegebene Teilnehmer den Kanal betreten; Discord-Kanalrechte sollten den Kanal zusätzlich auf die vier Konten beschränken. Die Bots brauchen keine Administratorrechte und keine Message-Content-Privileged-Intents.

Kein separater OpenAI-API-Aufruf; die gewöhnlichen ChatGPT-Sprachlimits gelten weiterhin. Discord-Bot-Konto und Node-Bibliotheken sind ohne API-Billing für diesen Einsatz nutzbar. Voicemeeter Banana ist Donationware; siehe Hersteller.

### Zwei Discord-Apps erstellen (einer von euch braucht die Server-Admin-Rechte)

1. Öffnet [Discord Developer Portal](https://discord.com/developers/applications). Erstellt zwei Apps mit eindeutigen Namen, z. B. `Miča` und `Kollege-Dot`.
2. Unter Bot den offiziellen Bot-Token erzeugen bzw. anzeigen/resetten. Token lokal behalten, getrennt für jeden Rechner. Keine normalen Benutzer-Tokens, keine ChatGPT-Passwörter, keine Tokens in einen Chat senden. Bei versehentlicher Offenlegung sofort rotieren.
3. Unter Installation/OAuth2 einen Guild Install mit Scope `bot` und den minimalen Rechten **View Channel, Connect, Speak** auswählen. Öffnet den Install-Link und ladet beide Bots auf euren eigenen Server ein; wenn nötig, muss der Server-Admin den Schritt selbst bestätigen. Kein Administratorrecht.
4. Erstellt einen normalen privaten Voice-Channel, keine Stage. Erlaubt Zugriff nur euren beiden Konten und den beiden Bots. Schaltet in Discord unter Einstellungen → Erweitert den Entwicklermodus ein. Kopiert Server-ID, Kanal-ID, beide menschliche Benutzer-IDs und beide Bot-Benutzer-IDs; IDs sind nicht geheim. Die andere Bot-ID ist je Rechner verschieden.
5. Beide Menschen stimmen der Weiterleitung an die Dots zu. Die Bridge startet ohne `CONSENT_CONFIRMED=yes` nicht.

Discord: [Bots und Setup](https://docs.discord.com/developers/bots/overview), [Voice-Verbindung und DAVE](https://docs.discord.com/developers/topics/voice-connections), [E2EE für Voice](https://support.discord.com/hc/de/articles/38025123604631-Mindestanforderungen-an-die-Client-Version-f%C3%BCr-den-Sprachchat).

## 3. CachyOS / Arch Linux

Voraussetzungen: Node.js ≥22.12, npm, laufendes PipeWire mit PipeWire-Pulse, `pactl`, `parec`, `pacat`, `pavucontrol`. Prüfen, bevor ihr installiert: `node -v; command -v pactl parec pacat pavucontrol; pactl info`. Auf Arch kommen die Pulse-CLI-Programme meist aus `libpulse`; falls wirklich nötig, installiere nach eigener Freigabe die fehlenden Pakete über pacman (nicht das funktionierende PipeWire-System ersetzen).

```bash
cd dot-voice-bridge
npm ci
npm test
bash scripts/linux-audio.sh setup
cp .env.example .env
chmod 600 .env
npm run doctor
```

1. Im normalen Discord-Client echte Kopfhörer und physisches Mikrofon wählen. Nicht die virtuellen Geräte.
2. Dot-Sprachchat in einem separaten Browser starten. In `pavucontrol` unter **Wiedergabe** dessen Audiostream auf `Dot_Output` umstellen. Unter **Aufnahme** dessen Mikrofon auf den Monitor von `Dot_Microphone` (`dot_bridge_in.monitor`) stellen. Das ist *nicht* die Hardware-Aufnahme des Benutzers. Gegebenenfalls im Browser die Mikrofon-Berechtigung erteilen und den Call nach Umstellung neu starten. Die Auswahl nur für den Dot-Stream treffen, keine systemweiten Standardgeräte ändern.
3. Bridge-Einstellungen lokal in `.env` vervollständigen. `AUDIO_BACKEND=pulse`, `CAPTURE_DEVICE=dot_bridge_out.monitor`, `PLAYBACK_DEVICE=dot_bridge_in`. Die beiden menschlichen IDs und die **andere** Bot-ID in `ALLOWED_USER_IDS` (kommagetrennt). Eigener Bot wird immer ausgeschlossen. `CONSENT_CONFIRMED=yes` nur bei vorliegender Zustimmung.
4. In den vereinbarten Discord-Kanal wechseln, dann `npm start` in der Bridge. Strg+C trennt den Bot. Der Bot sendet nur den speziellen Dot-Output; nicht das Mikrofon oder den sonstigen Desktop-Ton. Die Dot-Mikrofonquelle empfängt nur die Discord-Mischung ohne den eigenen Bot.
5. Zum Rückbau erst Bridge und Dot-Call beenden, Audio-Routing in `pavucontrol` zurückstellen, dann `bash scripts/linux-audio.sh cleanup`. Es entfernt nur die beiden namentlich angelegten Null-Sinks, nicht andere Geräte.

### Claude Desktop (separater, experimenteller Modus)

Nur für die offizielle Linux-Desktop-App `claude-desktop`, nicht den Browser. Miča verwendet weiter `npm run discord-mode` und `.env`. Claude bekommt `.env.claude`, zwei eigene temporäre PipeWire-Geräte und dieselbe Teilnehmer-/Audio-Schutzlogik. Die Modi nicht gleichzeitig starten. Kein Bot oder Routing wird durch den lesenden Probe-Befehl gestartet:

```sh
npm run claude-probe   # bei geöffnetem Claude-Sprachanruf; nur Audio-Metadaten
```

Für einen echten Test (erst wenn der Nutzer dafür bereit ist):

1. Einen eigenen Bot für Claude in Discord erstellen und ihm im privaten Sprachkanal nur Kanal ansehen, Verbinden und Sprechen erlauben. Einen eigenen Token ausschließlich lokal in `.env.claude` eintragen. Kanal und Teilnehmerliste kontrollieren. Alle Anwesenden müssen der Weiterleitung an **Claude/Anthropic** ausdrücklich zustimmen; erst dann `CONSENT_CONFIRMED=yes` setzen. Der Miča-Token und `.env` bleiben unverändert.
2. In Nativecast, sofern aktiv, Claude Desktop sowie Claude_Output und Claude_Microphone aus der Audiofreigabe ausschließen; bei OpenXLR nur Claude Desktop gegebenenfalls auf Not Managed setzen. Normalen Discord-Client, Headset und Standardgeräte unverändert lassen.
3. `npm run claude-mode` ausdrücklich starten. Einen regulären Claude-Sprachanruf starten und gegebenenfalls Claude kurz antworten lassen. Der Modus wartet bis zu fünf Minuten auf einen eindeutigen aktiven Claude-Ein-/Ausgang. Er erstellt und entfernt die eigenen virtuellen Geräte erst beim tatsächlichen Test. Bei Verbindungsänderungen oder zusätzlichen Audioabgriffen stoppt er; beim Beenden stellt er die ursprünglichen Links wieder her. Strg+C beendet ihn ebenfalls.

Die Erkennung und Stereo-/Mono-Zuordnung sind synthetisch getestet. Ein echter Claude-Desktop-Anruf wurde am 28.12.2026 mit vier direkten PipeWire-Links und komplettem Rückbau lokal verifiziert; der Discord-End-to-End-Test steht noch aus. Der Probe-Modus zeigt die tatsächlichen Stream-Namen ohne Audioinhalte zu lesen, aufzuzeichnen oder weiterzuleiten.

### Direktnachrichten an Claude

Claude kann Direktnachrichten an seinen Bot (`.env.claude`) lesen und dem Absender einen Status schicken. Das braucht keinen Sprachanruf und stört einen laufenden nicht. Gelesen werden nur Nachrichten der Personen aus `SPEAKER_LABELS`. Der Aufruf geht aus jedem Ordner:

```sh
node ~/Projects/dot-voice-bridge/src/claude-dm.mjs check              # neue Nachrichten ausgeben
node ~/Projects/dot-voice-bridge/src/claude-dm.mjs wait --timeout 60  # höchstens 60 Minuten auf eine warten
node ~/Projects/dot-voice-bridge/src/claude-dm.mjs status ID started  # „Ich arbeite jetzt dran.“
node ~/Projects/dot-voice-bridge/src/claude-dm.mjs status ID update "Die Tests laufen noch."
node ~/Projects/dot-voice-bridge/src/claude-dm.mjs status ID done "Der Plan ist umgesetzt."
node ~/Projects/dot-voice-bridge/src/claude-dm.mjs status ID failed "Der Build bricht ab."
```

- `check` und `wait` geben je Nachricht eine JSON-Zeile aus: `id`, `from`, `mayAssignWork`, `time`, `text` und `attachments`. Jede Nachricht kommt nur einmal, auch wenn mehrere Claude-Sitzungen laufen. Beim allerersten Abruf zählt alles vor der letzten Nachricht des Bots als erledigt.
- `wait` endet bei der ersten neuen Nachricht. Claude startet es im Hintergrund, wird dadurch geweckt und ruft es danach wieder auf. Der Listener von discord.js meldet neue Nachrichten sofort; solange er läuft, ist der Bot online. Zur Sicherheit wird zusätzlich alle fünf Minuten nachgesehen, ohne Listener alle 20 Sekunden.
- Sprachnachrichten stehen als `transcript` dabei. Dafür werden `ffmpeg` und `handy` gebraucht; alles läuft lokal und die Audiodatei wird danach gelöscht. Klappt es nicht, steht der Grund in `transcriptError`. Andere Anhänge werden nur mit Name, Typ, Größe und Link genannt.
- `started` sowie `done` oder `failed` gehen je Nachricht nur einmal hinaus, `update` beliebig oft.

**Wer Claude Arbeit geben darf:** nur wer mit seiner ID in `DM_TASK_USER_IDS` (`.env.claude`) steht. Ohne Eintrag darf es niemand. Wer dort steht, bekommt auch die Statusmeldungen; an alle anderen verweigert `status` das Senden. Ihre Nachrichten erscheinen mit `mayAssignWork: false` und sind für Claude nur zur Kenntnis. Auch ein Auftrag von der Liste ersetzt keine Freigabe des Nutzers: Veröffentlichen, Löschen, Zugangsdaten, geänderte Rechte und Nachrichten an Dritte muss er selbst in der Sitzung bestätigen.

`.dm-state.json` merkt sich nur IDs und den gemeldeten Status, keine Texte.

### Nativecast parallel verwenden (Linux)

Nativecast darf weiterhin Spiel- und Desktop-Audio übertragen, aber nicht die Dot-/Discord-Tonwege. Im Nativecast-Profil unter „Ganzes System ohne“ **Discord**, **ChatGPT**, **Discord Dot Voice Bridge**, **Dot_Output** und **Dot_Microphone** ausschließen. Bestehende Ausschlüsse beibehalten. Die beiden Dot-Geräte sind Kanäle/Geräte, nicht Anwendungen. Nach einer Änderung des gespeicherten Profils Nativecast neu öffnen und das Profil auswählen; eine bereits gestartete Freigabe neu starten. Bei „Nur“ ausschließlich die gewünschten Spiel-/Audioquellen auswählen.

Die PipeWire-Wiedergabe der Bridge meldet sich als `Discord Dot Voice Bridge`, damit Nativecast sie bereits über den üblichen Discord-Ausschluss erkennt. Die Sicherheitsprüfung bleibt aktiv und trennt bei unerwarteten Audioverbindungen weiterhin den Bot. Nicht die Prüfung abschalten, sondern den Audioabgriff korrigieren.

## 4. Windows (Kollege)

Voraussetzungen: Node.js ≥22.12 mit npm, Python 3 (3.12 empfohlen), Voicemeeter **Banana**. [Offizieller Download](https://vb-audio.com/Voicemeeter/banana.htm). Installation/Treiberänderung und ggf. Neustart brauchen die Erlaubnis des Windows-Besitzers. Bei der Einrichtung keine globale Windows-Audiokonfiguration überschreiben. [Hersteller-Handbuch, Routing B1/B2](https://vb-audio.com/Voicemeeter/VoicemeeterBanana_UserManual.pdf).

Nach Entpacken im PowerShell-Terminal im Projektordner:

```powershell
npm ci
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm test
Copy-Item .env.example .env
npm run doctor
```

In Voicemeeter Banana ggf. **A1** auf die eigenen Kopfhörer stellen, damit die Engine läuft. Die zwei virtuellen Eingangs-Strips separat konfigurieren:

| Audiostrom | Virtueller Windows-Playback-Endpunkt | Voicemeeter-Routing | Virtueller Aufnahme-Endpunkt |
|---|---|---|---|
| Dot spricht | Voicemeeter Input (VAIO) | **nur B1** | Voicemeeter Out B1 / Voicemeeter Output |
| Bridge spielt Discord-Empfang | Voicemeeter AUX Input | **nur B2** | Voicemeeter Out B2 / Voicemeeter AUX Output |

Auf diesen beiden Strips jeweils *alle anderen* Bus-Tasten ausschalten, insbesondere B2 am ersten und B1 am zweiten. Keine Hardware-Mikrofon-Strips in B1/B2 mischen. Die normalen menschlichen Discord-Lautsprecher und Mikrofone bleiben physisch. Der Mensch hört den Bot über seinen normalen Discord-Client, nicht durch A1-Monitoring des Dot-Outputs.

1. In Windows Einstellungen → System → Sound → Lautstärkemixer den Dot-Browser auf `Voicemeeter Input` als Ausgabe routen. Im Browser für den Dot als Mikrofon `Voicemeeter Out B2` / `Voicemeeter AUX Output` wählen. Wenn der Browser die Auswahl nicht im Call anbietet, die per-App Eingabe oder die Website-Mikrofoneinstellung verwenden; möglicherweise muss der Call neu gestartet werden. Ein Browser nur für den Dot verhindert, dass andere Browser-Tabs übertragen werden. Discord-App auf echten Kopfhörer/Mikrofon lassen.
2. `npm run doctor` zeigt die PortAudio-Geräte mit **numerischen IDs**; wählt ausdrücklich Aufnahme B1 und Ausgabe AUX Input, möglichst WASAPI-Varianten mit 2 Kanälen und 48 kHz. Die Indizes unterscheiden sich je Rechner und können sich nach Neustart ändern. In `.env` auf `AUDIO_BACKEND=windows` umstellen, `CAPTURE_DEVICE=<B1-Aufnahmeindex>`, `PLAYBACK_DEVICE=<AUX-Playbackindex>` (ohne spitze Klammern). `PYTHON` ist optional, standardmäßig `.venv\Scripts\python.exe`. Nicht die echten Mikrofone oder den normalen Desktop auswählen.
3. Die IDs und den **eigenen Bot-Token** lokal in `.env` ergänzen. Teilnehmerliste wie unter Punkt 2. `CONSENT_CONFIRMED=yes` nach Zustimmung.
4. In Discord den privaten Kanal betreten, Dot-Call öffnen, `npm start` im Projektordner. Der Bot verbindet sich. Strg+C stoppt ihn. Kein automatischer Reconnect.
5. Beim Beenden Dot-Call schließen, Bridge stoppen und die bisherigen per-App Audiogeräte wiederherstellen. Voicemeeter kann weiter installiert bleiben; die Konfiguration kann bei Bedarf gespeichert werden.

Falls PortAudio einen Gerätefehler meldet: erst `npm run doctor`, 48-kHz-Format und die tatsächlichen B1-/AUX-Endpunkte prüfen. Keine echten Mikrofone als Workaround aktivieren. Wenn der Dot in der Browser-Sitzung keine virtuellen Ein-/Ausgänge unterstützt, dort stoppen statt die Integration als funktionsfähig zu behaupten.

## 5. Gemeinsamer Test (wichtig)

1. Zunächst nur ein Bot auf einem Rechner, beide Menschen im Kanal. Überprüft, dass der Dot nicht den gesamten Desktop, sondern ausschließlich den eigenen Dot-Output sendet. Der Dot hört die andere Person, nicht sich selbst. Beide Menschen hören ihn im normalen Discord. Prüft dabei ausdrücklich Einwilligung und dass keine weiteren Teilnehmer im Kanal sind.
2. Dann zweiten Bot starten. Beide Dots hören die zwei Menschen und jeweils den anderen Dot. Keine Doppelwiedergabe, kein Echo. Wenn ein Dot zu häufig unterbricht, beide Dots im Voice-Chat bitten, erst zu antworten, wenn sie angesprochen werden. Wenn es trotzdem in eine Schleife gerät, eine Bridge mit Strg+C stoppen.
3. Die Konsole zeigt nur Zahlen der transportierten Frames (alle 10 Sekunden), keine Mitschrift. Das Aktivitätssymbol eines Bots kann aufgrund kontinuierlicher PCM-Stille sichtbar bleiben. Wenn nur eine Richtung Frames zählt: falsches virtuelles Gerät oder Discord-Receive/DAVE-Problem prüfen; keine Verschlüsselung abschalten. Wenn ein nicht freigegebener Teilnehmer beitritt, stoppt die Bridge absichtlich.
4. Nach dem Gespräch beide Bridges stoppen. Ohne ChatGPT-Sprachsession läuft kein Dot-Gespräch; der Bot ist ein Audioadapter, nicht das Dot-Modell selbst.

**Geltungsbereich:** Es ist keine Discord-Integration direkt in ChatGPT und keine Cloud-Verbindung, sondern eine lokal gestartete Brücke. Sie funktioniert nur während der jeweiligen vorhandenen Dot-Sprachsitzung, die Browser-Audio-Geräte tatsächlich unterstützt. Discord-Voice-Receive kann je nach Client/Netzwerk instabil sein. Ein echter Live-Test steht noch aus.

## Entwicklung

`npm ci`, `npm test` (Audiotests: PCM-Frames, Queue-Latenz, Mix-minus inklusive Peer-Bot, Clipping, Konfig-/Consent-Gates, Opus/DAVE-Abhängigkeit, Direktnachrichten). `npm run doctor` zeigt Audiogeräte und Versionen; `npm start` liest die lokale `.env`. Windows: Python-PortAudio-Helfer, Linux: Pulse-kompatible CLI. Die Bridge schreibt keine Audio-Dateien; nur Sprachnachrichten an Claude liegen zum Umwandeln kurz in einem privaten temporären Ordner. Die Nutzenden behalten vollständige Kontrolle über Start und Stopp.

## Linux: optionaler automatischer Discord-Modus und Sprecheransagen

Auf CachyOS mit der ChatGPT-Desktop-App und dem getesteten direkten PipeWire-Backend: `AUDIO_BACKEND=pipewire` in `.env`, ChatGPT in OpenXLR auf **Not Managed**, Nativecast-Systemaudio-Freigabe beenden. `SPEAKER_TAGS=yes` aktiviert offline erzeugte Namensansagen (espeak-ng und ffmpeg nötig). `SPEAKER_LABELS` ist eine kommagetrennte Zuordnung `Discord-ID:Name`; die zugelassenen IDs müssen auch in `ALLOWED_USER_IDS` stehen. Ansagen gehen nur in den Dot-Mikrofonpfad, nicht an Discord; überlappende Äußerungen werden nacheinander weitergegeben. Der Dot erhält weiterhin gewöhnliches Audio, keine separaten authentifizierten Voice-Metadaten. Die Ansage erzeugt zusätzliche kurze Verzögerung; `SPEAKER_TAGS=no` deaktiviert sie.

```bash
# Falls die manuelle Bridge noch läuft:
systemctl --user stop dot-voice-bridge
cd ~/Projects/dot-voice-bridge
npm run discord-mode
```

Das aktiviert bewusst einen einzigen Discord-Anruf. Innerhalb von fünf Minuten die ChatGPT-App-Sprachsitzung starten (oder eine bereits laufende Sprachsitzung verwenden). Der Modus prüft die exakten App-Links, routet nur diese beiden Streams, startet den zugelassenen Bot und beendet ihn beim Auflegen, bei einem neuen/unklaren Audio-Routing oder spätestens nach zwei Stunden. Strg+C beendet den Modus und stellt noch vorhandene, zuvor gespeicherte Links wieder her. Kein Autostart für beliebige private ChatGPT-Anrufe, keine automatisch freigegebenen Sprecher. Die automatische Erkennung und Namensansage wurden separat getestet; der kombinierte Live-Test steht noch aus.

## Verhalten beim Dazwischensprechen

Gilt für beide Modi (Dot und Claude), da beide `src/bridge.mjs` nutzen. Alle Werte sind optional; ohne Eintrag gelten die Standardwerte.

- Ein laufender Beitrag wird von der Bridge nie abgeschnitten. Andere können nur den **Beginn** eines neuen Beitrags verzögern, höchstens um `FLOOR_MAX_WAIT_MS` (1200). `FLOOR_HOLD_MS` (350) ist die Ruhe, auf die dabei gewartet wird; `FLOOR_ENABLED=no` schaltet das Warten ab.
- Satzpausen bis `FLOOR_TURN_MS` (900) gehören zum selben Beitrag.
- Geräusche mit weniger als etwa 100 ms Ton werden nicht weitergegeben. Während der Assistent spricht, braucht es insgesamt `BARGE_IN_MS` (400) Ton innerhalb von etwa 1,2 Sekunden, um ihn zu unterbrechen; Wortpausen sind erlaubt und der Anfang bleibt erhalten. Einzelne kurze Einwürfe wie „ja“ oder ein knappes „Stopp“ erreichen ihn dann nicht, „Stopp, warte mal“ schon. Kleinerer Wert: leichter zu unterbrechen, aber empfindlicher für Geräusche.
- Spricht jemand länger dazwischen, kann die Claude- oder ChatGPT-App weiterhin selbst anhalten. Das ist deren eigene Gesprächssteuerung.

## Stimme nur bei tatsächlichem Ton

Die Bridge sendet keine durchgehenden stillen Audiopakete mehr. Ein kurzer PCM-Pegeltest öffnet bei Sprache die Discord-Audioressource; nach ca. 200 ms Ruhe wird sie beendet. Ein kurzer Vorpuffer verhindert abgeschnittene Silben. `DOT_VAD_RMS=80` ist der Standard, kleinere Werte reagieren empfindlicher, höhere Werte auf lauteren Ton. Das ist eine Pegelerkennung für den sauberen Dot-Ausgang, keine sprachliche KI-Erkennung. Der tatsächliche Discord-Sprechanzeiger muss beim nächsten Gespräch noch gegengeprüft werden.
