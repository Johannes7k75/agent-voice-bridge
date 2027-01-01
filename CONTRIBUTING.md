# Contributing

Use English for code, identifiers, documentation and review notes. User-facing texts belong in `locales/en.json` and `locales/de.json`, German documentation in `docs/de/`. See [localization](docs/localization.md).

## Setup

Install Bun 1.5 or later, then `bun install --frozen-lockfile`. Bun provides the type checker, linter and formatter; do not shadow `check`, `lint` or `fmt` with package scripts. Test fixtures use fake Discord services and never need a real token. Do not place real settings in tests.

For the GUI, install current stable Rust. It was last built with Rust 1.100.1; older versions are untested. On Ubuntu, install native build dependencies before building:

```bash
sudo apt-get install build-essential pkg-config clang libssl-dev libfontconfig-dev \
  libwayland-dev libxkbcommon-dev libxcb1-dev libxkbcommon-x11-dev libvulkan1
```

See the [upstream GPUI Linux instructions](https://github.com/zed-industries/gpui/blob/main/docs/src/platforms/linux.md) for other distributions and graphics requirements. Windows requires the Rust MSVC toolchain, Visual Studio C++ Build Tools and a Windows SDK. The terminal bridge does not require the GUI build dependencies.

## Checks

```bash
bun run verify
cargo fmt --manifest-path app/Cargo.toml -- --check
cargo clippy --locked --manifest-path app/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path app/Cargo.toml
cargo build --locked --release --manifest-path app/Cargo.toml
```

The style rules are in `.oxfmtrc.json` and `.oxlintrc.json`, for example braces around every `if`. `bun lint --fix` applies most of them. Use `bun fmt` and `cargo fmt --manifest-path app/Cargo.toml` to apply formatting. Linux speaker-announcement integration tests require `espeak-ng` and `ffmpeg`; they explicitly skip when those tools are absent. Windows skips POSIX signal tests and POSIX file-permission assertions, not protocol or audio-mixing coverage. The GUI tests use `sh`, on Windows the one of Git for Windows; those for modes that only Linux has are skipped there. Hosted CI must be observed green before a release; its presence alone is not validation.

Python helper syntax can be checked with `python -m py_compile scripts/audio_windows.py`. On Windows also install `requirements.txt` in the documented virtual environment and run the helper's `list` command. Neither proves real capture/playback behavior.

## Architecture

| Directory                        | Responsibility                                                   |
| -------------------------------- | ---------------------------------------------------------------- |
| `src/commands`                   | Terminal entry points and diagnostics                            |
| `src/platform`                   | Composition root and interfaces (`shared`, `linux`, `windows`)   |
| `src/platform/linux`             | PipeWire routing, Linux audio, XDG catalog, `.desktop` menu      |
| `src/platform/windows`           | PortAudio/Voicemeeter audio, `.lnk` menu, diagnostics            |
| `src/discord`                    | Bot, participant checks, voice receive/send                      |
| `src/audio`                      | PCM frames, mixing, gates, announcements and backpressure        |
| `src/direct-messages`, `src/mcp` | DM state, transcription and MCP protocol                         |
| `src/reporting`                  | Shared events, listener reporter, terminal and GUI JSON          |
| `app/src/platform`               | Rust OS dispatch (`linux`, `windows`, `unsupported`)             |
| `app`                            | Rust/GPUI frontend; starts the same Bun commands                 |
| `locales`                        | English and German user-facing texts                             |
| `scripts`                        | Audio helpers and source-release packaging                       |
| `test`                           | Tests mirrored to `src`, plus `test/platform/boundaries.test.ts` |

OS-specific code lives strictly under `src/platform/{linux,windows}/` (with `src/platform/index.ts` as the only reader of `process.platform`) and `app/src/platform/{linux,windows}/` (with `app/src/platform/mod.rs` as the only OS `#[cfg(...)]` dispatch). `test/platform/boundaries.test.ts` enforces both boundaries automatically.

Start with `src/discord/voice-bridge.ts` and `src/platform/linux/modes/app-mode.ts`. The GUI consumes `src/reporting/events.ts` and keeps no audio or Discord implementation of its own.

## Dependency maintenance

```bash
bun outdated
bun audit
cargo update --manifest-path app/Cargo.toml --dry-run --verbose
```

Review release notes, update exact npm/Python pins deliberately, and commit both lockfiles after tests pass. Use `cargo audit --file app/Cargo.lock` and `pip-audit -r requirements.txt` when those audit tools are installed. Audit results describe known advisories, not an assurance of bug-free software. Dependabot checks npm, Cargo, pip and GitHub Actions weekly.

Do not force a dependency beyond an upstream exact version requirement. `gpui_platform_web 0.3.0` pins `unicode-properties =0.1.3`; 0.1.5 cannot currently be selected without changing upstream dependencies. This web-only dependency does not build on the Linux desktop target. Record such exceptions in the release notes.

## Release preparation

`bun run package-release` creates `dist/agent-voice-bridge-VERSION-source.tar.gz` and a SHA-256 file from an explicit list of project paths. It includes the working tree, so review the diff first. It excludes dependencies, build output, runtime settings and DM state. It requires `tar` on PATH (available on Linux and current Windows). Inspect the archive before distributing it.

The manual GitHub Actions release workflow validates and uploads a source artifact for review; it does not publish to npm, crates.io or GitHub Releases. Follow [release.md](docs/release.md) to choose a version, verify it, and obtain release approval.
