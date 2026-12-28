# Jio-Join Client

Make and receive calls on your **Jio fixed line (JioFiber / AirFiber voice)** from **Linux Desktop** or a **Linux Server**.

Inspired by [JioJoin Desktop](https://github.com/Pruthvirajcodes/jiojoin-desktop), `Jio-Join Client` is focused exclusively on Linux (`x86_64` and `arm64`) with a unified core powering:

1. **Linux Desktop App** — Electron + React UI with system tray, XDG autostart, desktop notifications, always-on-top incoming call popup, and Secret Service / KWallet keyring storage (`AppImage` / `.deb`).
2. **Linux Server Daemon + Web UI** — Headless `jiojoin-daemon` service with a built-in HTTP + SSE Web UI (`http://127.0.0.1:8780`) and `systemd` unit file.
3. **Linux CLI (`jiojoin-cli`)** — Full terminal control for pairing, dialing, answering, hold/swap, DTMF, call history, call waiting, call blocking, audio routing, and diagnostics.

## Features

- **Router discovery (Linux)**: Finds the Jio voice gateway via `jiofiber.local.html`, `ip -4 route` default gateway, Avahi mDNS (`_iduap._tcp`, `_wifiMeshAP._tcp`), stock fallbacks (`192.168.29.1`, `192.168.31.1`), or manual override.
- **Safe OTP onboarding**: Never sends an OTP on its own; only explicit **Request OTP** triggers `op_type=add`. Supports freeing your slot on sign-out (`op_type=remove`).
- **Automatic recovery**: Pure line state machine with exponential backoff + jitter, network interface change detection, and sleep/wake detection.
- **Full calling controls**: Outgoing smart Indian landline dialing (`0` trunk prefix, `00` international, short/USSD codes), incoming call card, mute, hold/resume, in-call DTMF keypad, call waiting (**Hold & Answer**, **Swap**), and **HD (AMR-WB)** indicator.
- **Router management (HTTPS 7443)**: ONT firmware/IMS health status, centralized **Call waiting** toggle, and centralized **Blocked numbers** list.
- **Audio**: Native PJSIP 2.17 C engine with `AMR-WB`, `AMR-NB`, and `PCMU`, ALSA/PipeWire/PulseAudio device selection, live microphone meter, and test tone.
- **Privacy & security**: TLS CN verification (`jiofiber.local.html`) on private IPv4 addresses only, SIP password kept strictly in memory, keyring or `0600` file storage, and automatic PII redaction in logs and diagnostics exports.

## Prerequisites (Linux)

- Node.js 22+ and `npm`
- For building the native C calling engine: `build-essential`, `pkg-config`, `libasound2-dev`, `perl`, `patch`, `curl`, `tar`

## Build & Run

```sh
npm install
npm run engine:build     # builds OpenSSL 3.5.9, AMR codecs, PJSIP 2.17, and jiojoin-engine
npm run build            # builds Desktop (Electron), Web UI, and Server/CLI bundles
```

### Desktop Mode

```sh
npm run dev              # live against your Jio router
npm run demo             # simulated router and calls (OTP: 246810)
npm run package:linux    # builds .AppImage and .deb in dist/
```

### Server & CLI Mode

```sh
npm run server           # starts headless daemon + Web UI on http://127.0.0.1:8780
npm run server:demo      # demo server mode (OTP: 246810)
npm run cli -- status    # query the daemon from terminal
npm run cli -- pair      # interactive OTP pairing from terminal
```

See [FIRST_RUN.md](FIRST_RUN.md) and [docs/server-setup.md](docs/server-setup.md) for detailed usage.

## Licence

GPL-3.0-or-later. Links PJSIP (GPL-2.0-or-later), `opencore-amr` and `vo-amrwbenc` (Apache-2.0), and OpenSSL (Apache-2.0).
