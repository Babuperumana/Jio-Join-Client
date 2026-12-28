<div align="center">
  <img src="build/icon.png" width="110" alt="Jio-Join Client">
  <h1>Jio-Join Client</h1>
  <p>
    Make and receive calls on your <strong>Jio fixed line (JioFiber / AirFiber voice)</strong> from <strong>Linux Desktop</strong> or a <strong>Linux Server</strong>.<br>
    Talks directly to the voice gateway on your Jio router over the LAN.
  </p>
  <p>
    Linux x86_64 &amp; ARM64 · Desktop App (AppImage / .deb) · Headless Server Daemon + Web Portal · CLI
  </p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/02-keypad-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/02-keypad-light.png">
    <img src="docs/screenshots/02-keypad-light.png" width="760" alt="Jio-Join Client Desktop keypad">
  </picture>
</div>

## Overview

Inspired by [JioJoin Desktop](https://github.com/Pruthvirajcodes/jiojoin-desktop), **Jio-Join Client** is built exclusively for Linux (`x86_64` and `arm64`) around a shared core (`src/core`) powering three interfaces:

1. **Linux Desktop App (`src/desktop`)** — Electron + React UI with system tray (`AppTray`), XDG autostart (`~/.config/autostart`), desktop notifications, always-on-top incoming call card, and Secret Service / KWallet keyring storage (`AppImage` / `.deb`).
2. **Linux Server Daemon + Web Portal (`src/server`)** — Headless `jiojoin-daemon` service with a real-time HTTP + SSE Web Portal (`http://127.0.0.1:8780`) and a ready-to-use `systemd` unit (`deploy/systemd/jio-join-client.service`).
3. **Linux CLI (`jiojoin-cli`)** — Complete terminal control for pairing, dialing, answering, hold/swap, DTMF, call history, call waiting, call blocking, audio routing, and diagnostics.

## Screenshots

### Linux Desktop App

| Setup &amp; Router Discovery | Active HD Call |
| :---: | :---: |
| <img src="docs/screenshots/01-setup-router-found-dark.png" width="400" alt="Router discovery"> | <img src="docs/screenshots/03-call-active-dark.png" width="400" alt="Active HD call"> |

| Recents | Settings |
| :---: | :---: |
| <img src="docs/screenshots/05-recents-dark.png" width="400" alt="Recents view"> | <img src="docs/screenshots/06-settings-light.png" width="400" alt="Settings view"> |

### Linux Server Web Portal (`jiojoin-daemon`)

| Web Portal — Keypad (`Server` mode) | Web Portal — Settings (`Server` mode) |
| :---: | :---: |
| <img src="docs/screenshots/web-01-keypad-dark.png" width="400" alt="Web Portal keypad"> | <img src="docs/screenshots/web-02-settings-light.png" width="400" alt="Web Portal settings"> |

## Features

- **Linux Router Discovery**: Finds the Jio voice gateway via `jiofiber.local.html`, `ip -4 route` default gateway, Avahi mDNS (`_iduap._tcp`, `_wifiMeshAP._tcp`), stock fallbacks (`192.168.29.1`, `192.168.31.1`), or manual override.
- **Safe OTP Onboarding**: Never sends an OTP on its own; only explicit **Request OTP** triggers `op_type=add`. Supports freeing your router slot on sign-out (`op_type=remove`).
- **Automatic Recovery**: Pure line state machine with exponential backoff + jitter, network interface change detection, and sleep/wake detection.
- **Full Calling Controls**: Smart Indian landline dialing (`0` trunk prefix, `00` international, short/USSD codes), incoming call card, mute, hold/resume, in-call DTMF keypad, call waiting (**Hold &amp; Answer**, **Swap**), and **HD (`AMR-WB`)** badge.
- **Router Management (HTTPS 7443)**: ONT firmware/IMS health status, centralized **Call waiting** toggle, and centralized **Blocked numbers** list.
- **Native Audio Engine**: PJSIP 2.17 C sidecar (`engine/src/engine.c`) with `AMR-WB`, `AMR-NB`, and `PCMU`, ALSA/PipeWire/PulseAudio device selection, live microphone meter, and test tone.
- **Privacy &amp; Security**: TLS CN verification (`jiofiber.local.html`) on private IPv4 addresses only, SIP password kept strictly in memory, keyring or `0600` file storage, auto-generated Bearer token when server binds beyond localhost, and automatic PII redaction in logs and diagnostics exports.

## Prerequisites (Linux)

- Node.js 22+ and `npm`
- For building the native C calling engine: `build-essential`, `pkg-config`, `libasound2-dev`, `perl`, `patch`, `curl`, `tar`

## Build &amp; Run

```sh
npm install
npm run engine:build     # builds OpenSSL 3.5.9, AMR codecs, PJSIP 2.17, and jiojoin-engine
npm run build            # builds Desktop (Electron), Web Portal, and Server/CLI bundles
```

### Desktop Mode

```sh
npm run dev              # live against your Jio router
npm run demo             # simulated router and calls (OTP: 246810)
npm run package:linux    # builds .AppImage and .deb in dist/
```

### Server &amp; CLI Mode

```sh
npm run server           # starts headless daemon + Web Portal on http://127.0.0.1:8780
npm run server:demo      # demo server mode (OTP: 246810)
npm run cli -- status    # query the daemon from terminal
npm run cli -- pair      # interactive OTP pairing from terminal
```

See [FIRST_RUN.md](FIRST_RUN.md) and [docs/server-setup.md](docs/server-setup.md) for detailed usage.

## Licence

GPL-3.0-or-later. Links PJSIP (GPL-2.0-or-later), `opencore-amr` and `vo-amrwbenc` (Apache-2.0), and OpenSSL (Apache-2.0).
