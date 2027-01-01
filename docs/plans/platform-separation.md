# Platform Separation Plan

Status: **Implemented & verified** (2026-12-31) — TypeScript (`src/platform/`) and Rust (`app/src/platform/`) separation implemented and verified on branch `platform-separation`, keeping `scripts/linux-audio.sh` and `scripts/audio_windows.py` at their existing paths. (`assistantOfApp` was already removed in `assistants-as-apps`.) Verification: `bun run verify` (341 pass, 1 skip, 0 fail), `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (88 pass, 0 fail), and `cargo check --target x86_64-pc-windows-gnu` (pass).

This document describes how to separate generic core code, Linux-only code, and Windows-only code into dedicated directories behind explicit interfaces and dependency injection — for both the **TypeScript/Bun core (`src/`)** and the **Rust/GPUI desktop app (`app/src/`)**.

## Architecture Principles

1. **Single composition root per runtime:**
   - In TypeScript, **only** `src/platform/index.ts` inspects `process.platform`.
   - In Rust, **only** `app/src/platform/mod.rs` contains `#[cfg(target_os = "linux")]` / `#[cfg(windows)]` module dispatch (aside from crate-root attributes such as `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` in `app/src/main.rs` and `app/build.rs`).
2. **Strict directory isolation:**
   - Linux-specific code lives exclusively under `platform/linux/`.
   - Windows-specific code lives exclusively under `platform/windows/`.
   - Unsupported-OS fallbacks (e.g., macOS) live in `platform/unsupported.ts` / `platform/unsupported.rs`.
   - Platform-independent helpers shared across backends live in `src/platform/shared/`.
   - Generic code (`commands`, `discord`, `audio`, `config`, `mcp`, `direct-messages`, `reporting`, `window`) imports **only** the abstract interfaces and types from `platform/` — never from `platform/linux/` or `platform/windows/`.
   - `platform/linux/` and `platform/windows/` never import each other.
3. **Dependency injection from entry points:**
   - Entry points (`src/commands/bridge.ts`, `doctor.ts`, `audio-leftovers.ts`, `install-app.ts`, `mcp-server.ts`, and `app/src/main.rs` / `window::open`) construct or obtain the `Platform` instance once and pass it (or the required sub-interface) down into core modules.
   - This allows both Linux and Windows code paths to be tested with fakes/mocks on any OS.
4. **Automated boundary enforcement:**
   - An architecture test (`test/platform/boundaries.test.ts`) fails if any generic module reads `process.platform` or imports directly from `platform/linux/` or `platform/windows/`, or if Linux and Windows modules cross-import.

---

## Part 1: TypeScript / Bun (`src/`)

Currently, Linux-only and Windows-only code is spread across `src/devices/`, `src/pipewire/`, `src/modes/`, `src/discord/app-identity.ts`, `src/shared/menu-entry.ts`, `src/shared/programs.ts`, `src/shared/project-files.ts`, `src/mcp/voice-call.ts`, `src/config/bridge-config.ts`, `src/config/config-file.ts`, and the commands under `src/commands/`.

### Target Directory Structure

```text
src/
  platform/
    types.ts                  # Central interfaces (Platform + sub-interfaces + shared types)
    index.ts                  # Composition root: createPlatform(os = process.platform), currentPlatform()
    unsupported.ts            # Fallback implementation for other OSes (e.g. macOS)
    shared/
      audio-processes.ts      # Common process wrapper (from src/devices/audio-processes.ts)
      leftovers.ts            # Shared Leftovers / RepairResult types and describeLeftovers()
    linux/
      index.ts                # createLinuxPlatform(): Platform
      audio/
        audio-devices.ts      # Dispatcher for pipewire/pulse + resolveManualDevices()
        pipewire-devices.ts   # from src/devices/pipewire-devices.ts
        pulse-devices.ts      # from src/devices/pulse-devices.ts
        route-guard.ts        # from src/devices/route-guard.ts
      pipewire/               # moved as a whole from src/pipewire/ (8 files)
        app-route.ts
        audio-graph.ts
        audio-journal.ts
        bridge-sinks.ts
        listeners.ts          # keeps only findListeners()
        route-plan.ts
        stream-names.ts
        virtual-sinks.ts
      modes/                  # moved as a whole from src/modes/ (5 files)
        app-mode.ts
        audio-leftovers.ts
        bridge-process.ts
        follow-app.ts
        running-bridges.ts
      app-catalog.ts          # XDG .desktop parser + hicolor icons (from src/discord/app-identity.ts)
      menu-entry.ts           # .desktop entry creation (from src/shared/menu-entry.ts)
      diagnostics.ts          # Linux checks for doctor (pw-cat/pactl, pactl list short)
      process.ts              # detached: true, .venv/bin/python, DISPLAY/WAYLAND_DISPLAY
    windows/
      index.ts                # createWindowsPlatform(): Platform
      audio/
        windows-devices.ts    # from src/devices/windows-devices.ts (PortAudio + deviceWarnings)
      app-catalog.ts          # Stub (empty catalog; future home for Start Menu / .exe icons)
      menu-entry.ts           # PowerShell Shell.Application .lnk (from src/shared/menu-entry.ts)
      diagnostics.ts          # Windows checks for doctor (audio_windows.py list + deviceWarnings)
      process.ts              # detached: false, .exe, .venv\Scripts\python.exe, hasGraphicalSession: true
```

This removes the mixed top-level folders `src/devices/`, `src/pipewire/`, and `src/modes/`. At the top level of `src/`:

- **Generic:** `audio/`, `commands/`, `config/`, `direct-messages/`, `discord/`, `mcp/`, `reporting/`, `shared/`
- **Platform layer:** `platform/{types,index,unsupported,shared,linux,windows}`

### Central Interface Draft (`src/platform/types.ts`)

```ts
export interface Platform {
  readonly id: 'linux' | 'windows' | 'unsupported';
  readonly audio: AudioPlatform;
  readonly appRouting: AppRoutingPlatform;
  readonly leftovers: LeftoversPlatform;
  readonly appCatalog: AppCatalog;
  readonly menuEntry: MenuEntryPlatform;
  readonly diagnostics: DiagnosticsPlatform;
  readonly process: ProcessPlatform;
}
```

Sub-interface responsibilities:

- **`AudioPlatform`**
  - `defaultBackend: AudioBackend` (Linux: `'pipewire'`, Windows: `'windows'`)
  - `defaultFallbackBackend: AudioBackend` (Linux: `'pulse'`, Windows: `'windows'`)
  - `supportedBackends: readonly AudioBackend[]`
  - `defaultManualDevices(backend: AudioBackend): { captureDevice: string; playbackDevice: string }`
  - `validateDevices(backend: AudioBackend, captureDevice: string, playbackDevice: string): void` (Windows: numeric IDs only)
  - `resolveManualDevices(audio: AudioConfig): { captureDevice: string; playbackDevice: string }` (Linux fills `{name}` with `dot`; Windows passes values through unchanged)
  - `openDevices: OpenAudioDevices` — add `readonly verifiesRoutes: boolean` to `AudioDevices` so `src/discord/voice-bridge.ts` no longer checks `backend !== 'windows'`.
- **`AppRoutingPlatform`**
  - `readonly supported: boolean`
  - `listActiveApps(): Promise<ActiveApp[]>` (Linux: PipeWire graph; Windows: `[]`)
  - `followApp(options: FollowAppOptions, context: CommandContext): Promise<void>` (Linux: `runAppMode`; Windows: throws localized `t('mode.app.linuxNeeded')`)
  - `describeAppAudio(appId: string): Promise<string[]>` (for `doctor`)
- **`LeftoversPlatform`**
  - `readonly supported: boolean`
  - `find(): Promise<Leftovers>` (Windows: `{ devices: 0, links: 0, busy: false }`)
  - `repair(): Promise<RepairResult>`
- **`AppCatalog`**
  - `findEntry(appId: string, fallbackName?: string): InstalledAppEntry | undefined`
  - `matchesSameInstalledApp(appId: string, otherId: string, fallbackName?: string): boolean`
  - `resolveIcon(candidate: string): string | undefined`
  - Completely decouples `src/discord/app-identity.ts` from `.desktop` files, `XDG_DATA_HOME`, and `hicolor` icon directories.
- **`MenuEntryPlatform`**
  - `create(folder?: string): MenuEntry` (`path`, `create(program)`, `remove()`)
- **`DiagnosticsPlatform`**
  - `requiredPrograms(backend: AudioBackend): readonly string[]`
  - `diagnoseAudioDevices(context: AudioDiagnosticsContext): Promise<boolean>`
- **`ProcessPlatform`**
  - `readonly spawnOptions: { detached: boolean; windowsHide: boolean }` (replaces `IN_OWN_GROUP` in `src/shared/programs.ts`)
  - `readonly defaultVenvPython: string` (replaces platform check in `src/config/bridge-config.ts`)
  - `readonly windowExecutable: string` (replaces `WINDOW_PROGRAM` platform suffix in `src/shared/project-files.ts`)
  - `hasGraphicalSession(): boolean` (replaces `hasScreen()` in `src/mcp/voice-call.ts`)

### Cross-Cutting Cleanup in Generic Code

- Move `listenerReporter()` from `src/pipewire/listeners.ts` to `src/reporting/listeners.ts` (pure event deduplication; currently the only reason `voice-bridge.ts` imports from `pipewire`).
- Move `assistantOfApp()` from `src/modes/follow-app.ts` to `src/config/app-mappings.ts` (pure config mapping, not Linux-specific).
- Move `AudioProcesses` from `src/devices/audio-processes.ts` to `src/platform/shared/audio-processes.ts`.
- Move `Leftovers`, `RepairResult`, and `describeLeftovers()` to `src/platform/shared/leftovers.ts` (or `src/platform/types.ts` for the types).
- Wire `const platform = createPlatform()` in `src/commands/bridge.ts`, `doctor.ts`, `audio-leftovers.ts`, `install-app.ts`, and `mcp-server.ts`, injecting the required sub-services into `VoiceBridge`, `loadBridgeConfig`, `VoiceCall`, etc.
- **Cross-platform config testing:** Allow `parseBridgeConfig` and `profileToSettings` to accept an optional `platform` parameter (defaulting to `currentPlatform()`) and/or look up backend rules via a backend registry in `src/platform/index.ts`, so Windows config validation tests in `test/config/bridge-config.test.ts` and `test/config/config-file.test.ts` keep running on Linux.

---

## Part 2: Rust / GPUI Desktop App (`app/src/`)

Currently, `#[cfg(target_os = "linux")]`, `#[cfg(windows)]`, and `#[cfg(unix)]` checks are scattered across `window.rs`, `mode.rs`, `mode_bar.rs`, `window/title_bar.rs`, `window/audio_settings.rs`, `window/leftovers.rs`, `window/general.rs`, `window/background.rs`, `profile_settings.rs`, `tray.rs`, `autostart.rs`, `single_instance.rs`, `bridge_process.rs`, `discord_directory.rs`, `config_file.rs`, `directory_cache.rs`, and `locations.rs`.

### Target Directory Structure

```text
app/src/
  platform/
    mod.rs                  # Platform trait, PlatformCapabilities struct, current() -> &'static dyn Platform
                            # (single location for #[cfg(target_os = "linux")] / #[cfg(windows)] dispatch)
    unsupported.rs          # Fallback for other targets (e.g. macOS)
    linux/
      mod.rs                # LinuxPlatform impl Platform
      tray.rs               # ksni StatusNotifierItem + PNG->ARGB (from app/src/tray.rs)
      autostart.rs          # XDG .desktop autostart (from app/src/autostart.rs)
      single_instance.rs    # Unix domain socket in XDG_RUNTIME_DIR (from app/src/single_instance.rs)
      app_catalog.rs        # XDG .desktop parser + hicolor icons (from app/src/profile_settings.rs)
      process.rs            # 0o600/0o700 permissions, "bun", hide_console = no-op, test_shell = "sh"
    windows/
      mod.rs                # WindowsPlatform impl Platform
      tray.rs               # Stub (supported = false; future home for Win32 tray implementation)
      autostart.rs          # Stub (supported = false; future home for Registry/Startup implementation)
      single_instance.rs    # Win32 CreateEventW + AllowSetForegroundWindow (from app/src/single_instance.rs)
      app_catalog.rs        # Stub (empty catalog)
      process.rs            # CREATE_NO_WINDOW, "bun.exe", permissions = no-op, Git Bash test_shell
```

### Rust Interface Draft (`app/src/platform/mod.rs`)

```rust
pub struct PlatformCapabilities {
    pub tray_supported: bool,
    pub autostart_supported: bool,
    pub app_routing_supported: bool,          // PipeWire app list, mode-bar editor, leftovers
    pub audio_backends: &'static [(&'static str, &'static str)],
    pub requires_manual_devices: bool,        // Windows: numeric device IDs required
    pub client_title_bar_shadow_px: f32,      // Linux: 40.0, Windows: 0.0
    pub title_bar_switches_live: bool,        // Linux: true, Windows: false (restart hint)
}

pub trait Platform: Send + Sync {
    fn capabilities(&self) -> PlatformCapabilities;

    // Lifecycle & desktop integration
    fn claim_single_instance(&self, show: bool) -> Instance;
    fn start_tray(&self) -> (TrayIcon, Receiver<TrayMessage>);
    fn autostart_folder(&self) -> Option<PathBuf>;
    fn read_autostart(&self, folder: &Path) -> Option<OpenAs>;
    fn write_autostart(&self, folder: &Path, program: &Path, choice: Option<OpenAs>) -> Result<()>;
    fn current_program(&self) -> Result<PathBuf>;

    // App discovery & icons
    fn application_dirs(&self) -> Vec<PathBuf>;
    fn icon_dirs(&self) -> Vec<PathBuf>;
    fn load_desktop_entries(&self, dirs: &[PathBuf]) -> Vec<DesktopEntry>;

    // Processes & file permissions
    fn configure_background_command(&self, command: &mut Command);
    fn bun_executable_name(&self) -> &'static str;
    fn set_private_file_permissions(&self, path: &Path);
    fn create_private_dir(&self, path: &Path) -> std::io::Result<()>;
}
```

### Concrete Improvements in `app/src/`

- **Remove duplicated `CREATE_NO_WINDOW`:** Currently duplicated in `app/src/bridge_process.rs` and `app/src/discord_directory.rs`, and missing from `app/src/active_apps.rs` and `app/src/window/leftovers.rs`. Every subprocess calls `platform.configure_background_command(&mut cmd)` instead.
- **Remove `cfg!()` from UI and mode logic:** `mode.rs`, `mode_bar.rs`, `window.rs`, `window/title_bar.rs`, `window/audio_settings.rs`, `window/leftovers.rs`, `window/general.rs`, and `window/background.rs` read only `self.platform.capabilities()` (injected into `BridgeWindow`, defaulting to `platform::current()`).
- **Cross-platform UI tests:** Tests in `app/src/window/tests.rs` and `app/src/mode_bar.rs` can inject a `FakePlatform` with Linux or Windows capabilities, allowing Windows UI behavior to be exercised on Linux.

---

## Part 3: Helper Scripts (`scripts/`), Tests (`test/`), Docs & Packaging

- **Tests (`test/`):** Mirror the new structure:
  - `test/platform/linux/` (tests for `pipewire/*`, `modes/*`, `pipewire-devices`, `pulse-devices`, `route-guard`, `menu-entry`, `app-catalog`)
  - `test/platform/windows/` (tests for `windows-devices`, `windows-helper`, `menu-entry`)
  - `test/platform/boundaries.test.ts` (enforces import boundaries and ensures `process.platform` appears only in `src/platform/index.ts`)
- **Helper scripts (`scripts/`):** Optionally move `scripts/linux-audio.sh` → `scripts/linux/audio.sh` and `scripts/audio_windows.py` → `scripts/windows/audio.py`. If moved, update `parents[2]` in `audio_windows.py` as well as `.github/workflows/ci.yml`, `docs/usage.md`, and `docs/de/guide.md`. Keeping them in `scripts/` avoids breaking documented user commands.
- **Docs & packaging:**
  - Update the architecture table in `CONTRIBUTING.md` and code links in `docs/de/guide.md`.
  - Verify `scripts/package-release.ts` (already copies `src`, `app/src`, `scripts`, and `test` recursively).

---

## Implementation Phases

1. **Phase 1 — TS foundation & cross-cutting decoupling**
   - Create `src/platform/types.ts` and `src/platform/shared/`.
   - Move `listenerReporter` → `src/reporting/listeners.ts` and `assistantOfApp` → `src/config/app-mappings.ts`.
   - Verify: `bun run verify`
2. **Phase 2 — Extract TS platform modules (`linux/` & `windows/`)**
   - Move `src/devices/*`, `src/pipewire/*`, `src/modes/*`, and platform-specific code from `app-identity.ts`, `menu-entry.ts`, `doctor.ts`, `programs.ts`, `project-files.ts`, and `voice-call.ts` into `src/platform/linux/` and `src/platform/windows/`.
   - Implement `src/platform/index.ts` and `src/platform/unsupported.ts`.
3. **Phase 3 — Switch TS commands & core to DI**
   - Update `bridge.ts`, `doctor.ts`, `audio-leftovers.ts`, `install-app.ts`, `mcp-server.ts`, `voice-bridge.ts`, `bridge-config.ts`, and `config-file.ts` to use injected `Platform`.
   - Move platform tests to `test/platform/{linux,windows}/` and add `test/platform/boundaries.test.ts`.
   - Verify: `bun run verify`
4. **Phase 4 — Rust platform layer (`app/src/platform/`)**
   - Add `Platform` trait, `PlatformCapabilities`, `platform/linux/*`, `platform/windows/*`, and `platform/unsupported.rs`.
   - Migrate `tray.rs`, `autostart.rs`, `single_instance.rs`, `profile_settings.rs` desktop/icon lookup, and process/permission helpers.
5. **Phase 5 — Switch Rust UI & tests to DI**
   - Pass `platform: &'static dyn Platform` into `BridgeWindow`, `window/*.rs`, `mode.rs`, and `mode_bar.rs`.
   - Verify:
     - `cargo fmt --manifest-path app/Cargo.toml -- --check`
     - `cargo clippy --locked --manifest-path app/Cargo.toml --all-targets -- -D warnings`
     - `cargo test --locked --manifest-path app/Cargo.toml`
     - `cargo build --locked --release --manifest-path app/Cargo.toml`
     - Optional Windows cross-check if the toolchain is installed: `cargo check --target x86_64-pc-windows-gnu --manifest-path app/Cargo.toml`
6. **Phase 6 — Docs, scripts & final verification**
   - Update `CONTRIBUTING.md`, `docs/de/guide.md`, and (if chosen) `scripts/` layout + CI/docs references.
   - Run the full verification suite once more.

---

## Open Decisions Before Implementation

1. **Git base:** Finish and commit the paused work on `assistants-as-apps` first, or build directly on top of it?
2. **Scope:** Refactor **both** TypeScript (`src/`) and Rust GUI (`app/src/`), or start with TypeScript only?
3. **Helper scripts (`scripts/`):** Move `scripts/linux-audio.sh` and `scripts/audio_windows.py` into `scripts/linux/` and `scripts/windows/`, or keep their current paths for command/doc stability?
4. **Boundary test strictness:** Enforce `process.platform` and `platform/{linux,windows}` import rules actively via `test/platform/boundaries.test.ts`?
