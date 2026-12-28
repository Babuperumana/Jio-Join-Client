# Linux Server Setup (`jiojoin-daemon` + `jiojoin-cli`)

`Jio-Join Client` can run completely headless on a Linux home server, NAS, or Raspberry Pi (`x64` / `arm64`).

## Running the Daemon

```sh
npm run build
node out/server/daemon.mjs --host 127.0.0.1 --port 8780
```

### Exposing the Web UI on your LAN

When binding to a non-loopback address (e.g. `--host 0.0.0.0`), the server automatically generates a secret access token in `~/.config/Jio-Join Client/server-token` (mode `0600`) and requires it for all `/api/*` requests and the Web UI.

```sh
node out/server/daemon.mjs --host 0.0.0.0 --port 8780
```

Use the token shown in `~/.config/Jio-Join Client/server-token` to unlock the Web UI or pass `--token <value>` to `jiojoin-cli`.

## Running with systemd

1. Build the engine and app (`npm run engine:build && npm run build`).
2. Copy the repo (or install artifacts) to `/opt/jio-join-client` (or edit the path in `deploy/systemd/jio-join-client.service`).
3. Install as a user service (recommended when using PipeWire/PulseAudio):

```sh
mkdir -p ~/.config/systemd/user
cp deploy/systemd/jio-join-client.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now jio-join-client
```

## CLI Quick Reference

```sh
node out/server/cli.mjs status
node out/server/cli.mjs pair
node out/server/cli.mjs dial 9876543210
node out/server/cli.mjs answer
node out/server/cli.mjs hangup
node out/server/cli.mjs recents --missed
node out/server/cli.mjs call-waiting on
node out/server/cli.mjs block +919876543210
node out/server/cli.mjs audio
node out/server/cli.mjs diagnostics
```
