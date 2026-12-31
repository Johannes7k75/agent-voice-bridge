# Platform support matrix

English is authoritative; [German user guide](de/guide.md). Last reviewed: 2026-12-31.

**Implemented** means there is a code path, not that hardware compatibility has been proven. **Historical** means an earlier README reported a successful check, not a rerun of the current candidate. CI checks do not replace microphone, driver and real-call tests.

| Feature                                    | Linux                                                                    | Windows                                                |
| ------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------ |
| Bun terminal bridge                        | Implemented; automated coverage                                          | Implemented; real-device validation pending            |
| GPUI desktop window                        | Build and headless tests available                                       | Implemented; native build/UI validation pending        |
| English / German                           | Both; English default                                                    | Both; English default                                  |
| PipeWire audio backend                     | Implemented; route graph tests                                           | Not available                                          |
| PulseAudio audio backend                   | Implemented; requires Pulse-compatible tools                             | Not available                                          |
| PortAudio / Voicemeeter backend            | Not a supported Linux setup                                              | Implemented; Python + sounddevice required             |
| Automatic Claude Desktop call routing      | Implemented; historical real-call success                                | Not available                                          |
| Automatic ChatGPT desktop call routing     | Implemented; real-call validation pending                                | Not available                                          |
| Browser voice call                         | Manual routing; dedicated browser instance recommended                   | Manual routing; B1/B2 isolation required               |
| Automatic route checks                     | PipeWire checks links and names listeners; Pulse checks helper placement | Not implemented; user must verify routes               |
| Consent and allowed-participant checks     | Implemented                                                              | Implemented                                            |
| Mute all / individual participants         | Implemented and tested with simulated audio                              | Implemented; device test pending                       |
| Local speaker names                        | espeak-ng + ffmpeg; English/German                                       | Optional external tools; unvalidated, keep disabled    |
| Direct-message read/send/wait              | Implemented; historical live-bot checks                                  | Portable code; live-bot test pending                   |
| Local voice-message transcription          | ffmpeg + compatible handy CLI                                            | Unvalidated; ordinary text DMs do not require it       |
| MCP message tools                          | Implemented                                                              | Implemented; native client test pending                |
| MCP automatic voice-call tools             | Implemented                                                              | Not available                                          |
| Detection of existing bridges              | Best-effort Linux automatic modes                                        | Not implemented                                        |
| Automatic reconnection after voice failure | Deliberately disabled                                                    | Deliberately disabled                                  |
| POSIX signal cleanup                       | Tested on Linux                                                          | Different OS behavior; GUI input-close cleanup is used |
| Source release archive                     | Supported packaging target                                               | Extract and install dependencies locally               |
| Signed installer / bundled executable      | Not provided                                                             | Not provided                                           |

The initial release target is **x86-64**. There is no validated minimum distribution or Windows version yet. Hosted CI targets Ubuntu 24.04 and Windows Server 2022; that is build evidence only, not a promise about desktop audio. macOS, WSL audio and ARM builds have no release commitment.

Windows release claims require a real Windows 11 machine with Voicemeeter Banana, a fresh Python environment, stereo/48 kHz devices and a tested browser microphone selector. Linux GUI operation needs a graphical Wayland or X11 session and compatible graphics drivers. See [release.md](release.md) for the acceptance checklist.

## Required programs

| Component                            | Linux                                                               | Windows                                                                        |
| ------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Runtime                              | [Bun](https://bun.com) 1.5 or later                                 | Bun 1.5 or later                                                               |
| Audio                                | PipeWire, `pipewire-pulse`, `pw-cat`, `pw-dump`, `pw-link`, `pactl` | Python 3 and [Voicemeeter Banana](https://vb-audio.com/Voicemeeter/banana.htm) |
| Manual PulseAudio backend            | `parec`, `pacat`, `pactl`                                           | Not available                                                                  |
| Optional desktop window              | Rust and GPUI Linux build dependencies                              | Rust MSVC toolchain and Visual Studio C++ Build Tools                          |
| Optional speaker announcements       | `espeak-ng`, `ffmpeg`                                               | Not validated; leave them switched off                                         |
| Optional voice-message transcription | `ffmpeg`, a compatible `handy` CLI                                  | Not validated                                                                  |
