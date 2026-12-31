# Release readiness

Review date: **2026-12-31**. Target: a source release for Linux, with an explicitly experimental Windows manual backend. This checklist is not a claim that the project is already released or bug-free.

## Required before public release

- [x] Choose and add a project license, copyright owner and package license metadata. **MIT** added (`LICENSE`, © 2026 Johannes7k75) with `license` metadata in `package.json` and `app/Cargo.toml`; confirm the copyright name is the intended legal owner before publishing.
- [ ] Choose the public repository URL, maintainer/contact information, issue tracker and security-reporting channel; add these to package metadata and documentation.
- [ ] Choose the release version, update `package.json`, `app/Cargo.toml`, `app/Cargo.lock`, the MCP server version and changelog together, and create the tag only after review.
- [ ] Observe the new Linux and Windows CI jobs passing on the intended commit. Local Linux tests do not prove Windows support.
- [ ] Complete real-call acceptance tests below for Claude/Linux and ChatGPT/Linux. Earlier real calls used an older state.
- [ ] Test Windows on real hardware before calling it supported. If shipping first, label Windows experimental in the release notes.
- [ ] Verify both languages visually, including minimum window size, mute controls, errors and device names. Confirm English on a fresh install and German with the documented variable.
- [ ] Run dependency audits and review all findings/accepted exceptions. Repeat close to the release date.
- [ ] Build and inspect the source archive, extract it into a clean folder and follow the README from scratch. Confirm no secrets, DM state, recordings or local caches are included.
- [ ] Record tested OS, app, driver, runtime and hardware versions in release notes. Obtain maintainer approval before publishing.

The release workflow currently produces review artifacts only. npm `private: true` and Cargo `publish = false` are intentional for an application. Publishing to a package registry would need an installable CLI layout, a binary entry point, bundled assets and different project-root resolution; removing these flags alone is insufficient.

## Real-call acceptance test

Use a private channel, consenting participants and dedicated test bots. Do not record the conversation or put tokens in logs.

1. Install from a clean extracted source archive and confirm the selected assistant's doctor checks.
2. Verify each direction separately with two participants: both hear the assistant, the assistant hears approved participants, and it never hears its own output.
3. Confirm unrelated application audio and the physical microphone are not being sent through the virtual routes. For Linux, test the route guard with a deliberately added audio tap.
4. Join with an unapproved account and move the bot: the bridge must stop. Disconnect networking: it must not reconnect by itself.
5. Test mute-all, hold-to-mute, individual mute, leave/rejoin and a new call. Muted audio must not replay later.
6. Exercise interruptions at the template thresholds and check for truncated first syllables or accumulated delay during a sustained conversation.
7. Hang up, stop from the terminal, close the GUI, and end the MCP session. Verify the bot leaves, helpers exit and original Linux routes return. Defaults must stay unchanged.
8. Test missing consent, missing devices, invalid assistant name and invalid settings: errors should be readable and never contain the token.

For Windows additionally test Voicemeeter B1/B2 isolation, stereo/48 kHz capture/playback, normal Discord on physical devices, reboot/device-index changes, GUI close and a missing Python/helper. **Audio routes must remain marked unverified**, because the Windows backend has no route graph monitor. Test a Windows desktop OS, not just a hosted server runner.

## DM and MCP acceptance

Check one allowed and one disallowed sender, duplicate `started`/completion statuses, forwarded text, local transcription failure, and interrupted downloads. Read state should survive restart. A crash at the delivery/state boundary can cause repeat delivery; do not claim exactly-once behavior across crashes.

Test `wait_for_message` with and without task support and in an idle real client. Test multi-hour waits and session termination. No network request should send a message merely as a side effect of testing startup. Linux voice-call tools must reject unsupported platforms clearly.

## Dependency review

The npm registry reported only opusscript outdated; it was updated to 0.1.1. PyPI reports sounddevice 0.5.6; the Windows requirement was updated. Compatible Cargo updates were reviewed, including syn 3.0.14. Upstream `gpui_platform_web` still requires exactly `unicode-properties 0.1.3`, although 0.1.5 exists. Do not override that constraint without an upstream compatibility change.

Primary sources: [npm package registry](https://www.npmjs.com/package/opusscript), [sounddevice on PyPI](https://pypi.org/project/sounddevice/), [GPUI Kit on crates.io](https://crates.io/crates/gpui-kit). See [CONTRIBUTING.md](../CONTRIBUTING.md) for repeatable audit/update commands. OS packages, graphics/audio drivers and external assistant apps depend on the target machine and must be checked there.

## Local review results

The Linux review passed 319 Bun tests, TypeScript checking, lint with zero warnings, formatting, and 86 Rust tests. Rust Clippy passed with warnings denied. Tests cover simulated audio/Discord behavior and do not establish that a real Windows call works. English and German headless screenshots were inspected.

A review on Windows 11 Home (build 26300, Bun 1.5.0, Python 3.12.10, Rust 1.101.0 MSVC, sounddevice 0.5.6) passed the Bun tests (356 passed, 9 POSIX or Linux tests skipped), 71 Rust tests, Clippy with warnings denied and the release build. The window was started, used and closed. The bridge ran with a simulated Discord and real devices: a virtual loopback over WASAPI playback and MME capture passed speech in both directions, muting silenced it, and no helper was left behind. **Not tested on Windows:** a real Discord call, a running Voicemeeter with B1/B2 isolation, and WASAPI capture with sound.

The audits ran before the last changes and must be repeated for a release. The npm audit checked 52 packages with no known vulnerabilities; pip-audit also found no known vulnerabilities. RustSec reported no known vulnerabilities, but reported unmaintained crates. The direct `chrono` dependency was replaced with current Jiff 1.1.1. These transitive warnings remain and require upstream tracking/release acceptance:

| Package                  | Advisory                                                                   | Status                              |
| ------------------------ | -------------------------------------------------------------------------- | ----------------------------------- |
| `paste 1.0.15`           | [RUSTSEC-2024-0436](https://rustsec.org/advisories/RUSTSEC-2024-0436.html) | Unmaintained transitive dependency  |
| `ttf-parser 0.25.1`      | [RUSTSEC-2026-0192](https://rustsec.org/advisories/RUSTSEC-2026-0192.html) | Unmaintained transitive dependency  |
| `zbus_names 4.3.5`       | [RUSTSEC-2026-0371](https://rustsec.org/advisories/RUSTSEC-2026-0371.html) | Functionality moved into newer zbus |
| `zvariant 5.15.2`        | [RUSTSEC-2026-0370](https://rustsec.org/advisories/RUSTSEC-2026-0370.html) | Functionality moved into newer zbus |
| `zvariant_derive 5.15.1` | [RUSTSEC-2026-0372](https://rustsec.org/advisories/RUSTSEC-2026-0372.html) | Functionality moved into newer zbus |

These are maintenance advisories, not currently reported vulnerabilities. No advisory is suppressed in configuration. The package graph is not fully maintained merely because all compatible versions are installed. The newer `unicode-properties` remains blocked by an upstream exact version requirement.

## Packaging and publishing

1. Complete the checklist and update release notes; review `git diff --check` and the full diff.
2. Run the TypeScript checks, Rust format/Clippy/tests, and release build documented in CONTRIBUTING.
3. Run `bun run package-release`; inspect `tar -tzf dist/agent-voice-bridge-VERSION-source.tar.gz` and verify the adjacent SHA-256 file.
4. Extract to a clean directory, install frozen Bun dependencies, and rebuild the GUI with `--locked`. The archive contains source and configuration templates, not a ready-to-run bundled app.
5. Publish the approved tag and attach the source archive/checksum manually. Clearly state the platform matrix, known limitations and installation requirements.

Standalone binaries/installers need additional work: bundling Bun, source/assets and the Windows helper; native runtime dependencies; installer/uninstaller behavior; license notices; code signing; and clean-machine tests. None of those is supplied by the source archive workflow.
