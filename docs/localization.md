# Localization

English is the source and default language. German is the secondary supported language. Documentation, identifiers, commands, flags, filenames and protocol fields use English. The [README](../README.de.md) and the [user guide](de/guide.md) also exist in German.

## Choosing a language

Choose the language in the window under **Settings → General**. It is stored as `language` in `config.toml` and also applies to commands and the MCP server from their next start. Without that entry, `AGENT_VOICE_BRIDGE_LANGUAGE=en` or `de` in the process environment decides. It is not read from `.env` or `.env.claude`. OS locale does not override the English default. German regional variants such as `de-DE` and `de_DE.UTF-8` are accepted; unsupported values fall back to English.

```bash
AGENT_VOICE_BRIDGE_LANGUAGE=de bun run app
AGENT_VOICE_BRIDGE_LANGUAGE=en bun run claude-mode
```

```powershell
$env:AGENT_VOICE_BRIDGE_LANGUAGE="de"
bun run app
```

For MCP, put the variable in the server's environment configuration.

## Translation coverage

The app's controls, states, mode descriptions, terminal and structured-event messages, configuration errors, MCP tool descriptions, canned DM replies and local speaker announcements are translated. The language does not change JSON keys or tool names. Names, transcripts, message content, paths, third-party program errors and low-level developer diagnostics remain as received. The Windows audio helper reads the same catalog; the Linux setup helper contains its few messages itself.

## Adding or changing a message

TypeScript uses the `t` tagged-template helper from `src/i18n.ts`. English text stays at its call site. Interpolations become numbered placeholders in `locales/de.json`:

```typescript
t`${name} is speaking`;
```

The corresponding German catalog entry is `"{0} is speaking": "{0} spricht"`. Preserve every placeholder, including repetitions, and do not translate user values. Replacement is single-pass, so a name containing placeholder syntax is not interpreted again. Missing entries fall back to English, but the catalog coverage test must pass before merging.

Rust reads the same catalog at compile time through `app/src/i18n.rs`; static strings use `t("Ready")`. Shared translations therefore do not drift between the window and bridge. Any catalog change requires rebuilding the GUI.

Run `bun run verify` and `cargo test --locked --manifest-path app/Cargo.toml`. Tests check locale selection, placeholder parity, catalog coverage, and English/German CLI help. Existing behavior tests run in English deterministically. Also inspect both languages visually at the minimum window size; automated text tests do not establish that labels fit.

Keep the English README current first, then update `README.de.md` and the German guide in the same change. The platform and release documents are authoritative when older historical testing notes differ. Do not copy confidential settings or conversation content into translation fixtures.
