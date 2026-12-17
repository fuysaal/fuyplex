<div align="center">

<img src="resources/icon.png" alt="Fuyplex" width="96" height="96" />

# Fuyplex

**A secure, modern SSH client and terminal for Windows, Linux and macOS.**

Free and open source under the Apache 2.0 licence. No account, no licence key, no host limit, and nothing is ever sent anywhere — all data stays on your computer.

[Features](#features) · [Installation](#installation) · [Build from source](#build-from-source) · [Development](#development) · [Security](#security) · [Contributing](#contributing) · [Licence](#licence)

</div>

---

## Overview

Fuyplex is a desktop application that brings a fast local terminal and a full remote-connection manager into one window. It is built on [Electron](https://www.electronjs.org/), with a native-feeling, keyboard-driven interface and a tabbed, splittable workspace.

It speaks SSH, SFTP, Telnet, serial and Remote Desktop, manages your hosts and keys, and keeps everything local — there is no cloud service behind it and no telemetry. Every feature is included for everyone; the project is a single, fully open codebase.

<div align="center">

<img src="resources/screenshot.png" alt="Fuyplex showing the host sidebar and a split terminal" width="900" />

</div>

## Features

- **Terminals** — fast, GPU-accelerated local terminals (PowerShell, cmd, WSL, bash and more), with tabs and split panes.
- **SSH & SFTP** — connect to remote hosts, browse and edit remote files in the built-in editor, and transfer files.
- **Telnet, serial and Remote Desktop** — reach legacy devices, serial consoles and RDP targets from the same place.
- **Host & key management** — organise hosts into groups and workspaces, store SSH keys, and connect quickly.
- **Port forwarding & jump hosts** — set up local, remote and dynamic tunnels, and chain through bastion hosts.
- **Macros and the button bar** — bind common commands to buttons and run them with one click.
- **Session recordings** — record terminal sessions in [asciinema](https://asciinema.org/) format.
- **Project mode** — group work into projects, collect evidence and generate reports.
- **Reverse-shell listener** — a built-in listener for catching reverse shells.
- **Local AI assistant** — an optional, on-device assistant (off by default).
- **Privacy by design** — no account, no licence key, no host limit; nothing leaves your machine.

## Installation

Download the file for your system from the [latest release](https://github.com/fuysaal/fuyplex/releases/latest), then follow the steps below.

### Windows

1. Download `Fuyplex-<version>-setup.exe`.
2. Double-click it and follow the installer. Fuyplex installs for the current user — no admin rights needed.
3. Launch it from the Start menu.

Prefer not to install? Download `Fuyplex-<version>.exe` (portable) and just run it. An `.msi` is also provided for managed/enterprise deployment.

### Linux

**AppImage** (works on most distributions):

```bash
chmod +x Fuyplex-<version>-x86_64.AppImage
./Fuyplex-<version>-x86_64.AppImage
```

**Debian / Ubuntu** (`.deb`):

```bash
sudo apt install ./Fuyplex-<version>-amd64.deb
```

### macOS

The macOS build is **experimental** (Apple Silicon, M1 or later): it passes the full test suite on a macOS CI runner but is not signed or notarized.

1. Download `Fuyplex-<version>-arm64.dmg`, open it and drag Fuyplex to Applications.
2. macOS blocks the first launch of unsigned apps: right-click Fuyplex → **Open**, or run `xattr -dr com.apple.quarantine /Applications/Fuyplex.app`.

Intel Macs: [build from source](#build-from-source).

### Verify your download (optional)

Each release ships a `SHA256SUMS.txt`. To confirm a file is intact:

```bash
sha256sum -c SHA256SUMS.txt     # Linux
# macOS: shasum -a 256 -c SHA256SUMS.txt
```

> Builds are unsigned, so your operating system may warn you on first launch. On Windows, click **More info → Run anyway**. This is expected for an independent, open-source application.

## Build from source

### Prerequisites

- [Node.js](https://nodejs.org/) 20 or newer
- npm (bundled with Node.js)
- A C/C++ toolchain for native modules (build tools on Windows, `build-essential` on Linux, Xcode command-line tools on macOS)

### Steps

```bash
git clone https://github.com/fuysaal/fuyplex.git
cd fuyplex
npm install

# Run in development with hot reload
npm run dev

# Produce an installer for your platform
npm run dist          # Windows
npm run dist:linux    # Linux
npm run dist:mac      # macOS (experimental)
```

The packaged output is written to `dist/`.

## Development

Fuyplex uses [electron-vite](https://electron-vite.org/) with TypeScript and React.

```bash
npm run dev        # start the app with hot reload
npm run check      # lint + typecheck
npm test           # unit tests (Vitest)
npm run test:e2e   # end-to-end tests (Playwright)
```

### Project layout

```
src/
  main/       Electron main process (windows, IPC, SSH, PTY, backups)
  preload/    Secure bridge exposed to the renderer
  renderer/   React UI
  shared/     Types and helpers shared across processes
tests/
  unit/       Vitest unit tests
  e2e/        Playwright end-to-end tests (real window)
```

Please run `npm run check` and `npm test` before opening a pull request. A pre-commit hook runs the same checks.

## Security

Fuyplex is a tool for connecting to remote systems, so we take its security seriously:

- The renderer runs with context isolation; privileged work happens only in the main process.
- Secrets such as private keys are redacted from logs and error reports.
- Nothing is transmitted to any server — there is no telemetry and no activation.

If you find a security problem, please report it privately through the repository's **Security** tab rather than a public issue.

## Contributing

Contributions are welcome — bug reports, fixes and improvements. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first, and open an issue to discuss larger changes before starting.

## Licence

Fuyplex is released under the [Apache License 2.0](LICENSE).

Copyright 2026 Fatih UYSAL.

Third-party components are listed in [resources/THIRD_PARTY_NOTICES.txt](resources/THIRD_PARTY_NOTICES.txt).
