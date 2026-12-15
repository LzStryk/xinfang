# XinFang · 心房

<p align="center">
  <img src="apps/desktop/assets/branding/app-icon-512.png" width="112" alt="XinFang icon" />
</p>

<p align="center">
  A local-first Windows desktop app for couples in long-distance relationships:<br />
  chat, files, mood, and watching videos together.
</p>

<p align="center">
  <a href="https://github.com/LzStryk/xinfang/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/LzStryk/xinfang/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-yellow.svg" /></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6" />
  <img alt="Electron 33" src="https://img.shields.io/badge/Electron-33.4.11-47848F" />
</p>

> XinFang is not affiliated with Bilibili, Radmin VPN, or any third-party platform.

[简体中文](README.md) · [Architecture](docs/ARCHITECTURE.md) · [Development](docs/DEVELOPMENT.md) · [Privacy](PRIVACY.md)

## What it is

XinFang is a two-person Windows desktop app. One computer runs the room service; the other can join via the **built-in two-person network** (EasyTier invite code), **Radmin VPN**, or a LAN. No self-hosted public server, domain, or Docker is required.

- **Built-in two-person network**: create/join an `XF-` invite code; Radmin VPN, LAN and manual host addresses remain supported.
- **New UI theme**: V1.4.0 refreshes the warm theme, icon, main window and controls.
- **Chat**: text, images, GIFs, dragged files/folders, local SQLite cache, retry.
- **Watch together**: in-app browser, synchronized navigation, play/pause/progress sync, leader switching, tab-switch cooldown, shared danmaku.
- **Stickers**: one custom image/GIF library shared by chat and danmaku; drag-and-drop import, live delete sync.
- **Companionship**: mood, avatar cropping, poke, minimal mode, tray, auto-launch, themes.
- **Local-first**: files stream over the LAN; room passwords use bcrypt; desktop session tokens use Electron `safeStorage`.

## Download

See [GitHub Releases](https://github.com/LzStryk/xinfang/releases):

| File | Purpose |
|---|---|
| `XinFang-<version>-setup.exe` | Installer with desktop/Start Menu shortcuts |
| `XinFang-<version>-portable-install.zip` | Portable installer; run `Install.cmd`, no system Temp dependency |
| `XinFang-<version>-win-x64.zip` | Standalone unpack-and-run folder |

Current version: **1.4.0**. Windows 10/11 x64. The installer is currently **unsigned**; download only from this repository and verify the SHA-256.

## Quick start

1. Open XinFang on both PCs and click **Two-person network**: one side creates and shares an `XF-` invite code, the other joins.
2. Radmin VPN, a LAN and manual host address/port remain supported.
3. Open the same video page in the in-app browser; either side can start sync.
4. Either person can take over as leader. Tab switches have a 900 ms cooldown; only the active tab participates.

See [docs/NETWORK.md](docs/NETWORK.md) for firewall and troubleshooting notes.

## Tech stack

- Electron 33, React 18, electron-vite, WebContentsView
- Node.js room service, `ws`, better-sqlite3, bcryptjs
- TypeScript + Zod shared protocol
- electron-builder, Inno Setup (classic NSIS fallback)

```mermaid
flowchart LR
  A[PC A: Electron + room service + SQLite] <-- Two-person network / Radmin / LAN --> B[PC B: Electron client]
  A --> W[In-app browser / video page]
  B --> W
```

## Repository layout

```text
apps/desktop   Electron main process, React UI, in-app browser, danmaku
apps/server    HTTP/WebSocket room service, SQLite, integration tests
packages/shared Shared Zod schemas and protocol types
docs/          Architecture, development, network, release and launch docs
```

## Development

Requirements: Windows x64, Node.js 20+, pnpm 9.15.4, Python 3.11, Visual Studio Build Tools 2022 with the C++ desktop workload.

```powershell
corepack enable
corepack prepare pnpm@9.15.4 --activate
pnpm install
pnpm dev
```

```powershell
pnpm build
pnpm --filter @tongpin/server test
pnpm dist:win
```

`better-sqlite3` is a native module; the test and Electron builds use different ABIs and rebuild automatically. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Privacy and security

- No project-operated cloud, telemetry, or ad SDK; chat/files stay between the two devices in a room.
- The built-in network uses EasyTier; the first join may download components from GitHub, and EasyTier public nodes may be used for discovery/relay. Share invite codes only with trusted people.
- The room service uses HTTP/WebSocket for the two-person network/Radmin/LAN. It is not a hardened public service; **do not port-forward it to the internet**.
- The in-app browser does not sync cookies, sessions, forms, passwords, scroll position, or history. Third-party sites have their own policies.
- User data lives in `%APPDATA%\同频`; uninstall preserves it.
- Report vulnerabilities privately via GitHub Security Advisories; do not post exploit details publicly.

See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Known limitations

- Windows x64 only; the host must remain online.
- One active room; designed for two people on a trusted network.
- The installer is unsigned; there is no auto-update channel.
- In-app browser and video sync depend on third-party page structure and may break when sites change.
- Compatibility has not yet been validated across a large matrix of real dual-machine Windows environments.

## Contributing

Issues, PRs, docs, translations and dual-machine test reports are welcome:

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- [docs/RELEASE.md](docs/RELEASE.md)
- [GitHub publishing guide](docs/GITHUB_SETUP.md)

Do not paste real passwords, tokens, room codes, IPs, chat logs, or unredacted screenshots.

## License

MIT. Third-party components keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
