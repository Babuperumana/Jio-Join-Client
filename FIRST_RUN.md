# First Run Guide

## 1. Requirements

- Your Linux desktop or server must be connected to your **JioFiber / AirFiber** LAN or Wi-Fi with no VPN active.
- Keep the mobile phone registered with your Jio line nearby to receive the one-time verification code (OTP).
- Note the router's device whitelist limit (typically 6 devices including Jio's mobile/STB apps).

## 2. Pairing (Desktop or Web UI)

1. Open **Jio-Join Client** (Desktop app, or `http://127.0.0.1:8780` in Server mode).
2. **Step 1 — Jio router found**: Confirm your router's model and IP address, then click **Continue**.
3. **Step 2 — Name this device**: Choose a name (e.g. `Ubuntu Desktop` or `Home Server`) and click **Continue**.
4. **Step 3 — Confirm it's you**: Click **Request OTP**, enter the SMS code, and click **Verify**.

## 3. Pairing from Terminal (Headless Linux Server)

```sh
node out/server/daemon.mjs &
node out/server/cli.mjs pair
node out/server/cli.mjs status
```

## 4. Data & Logs

- Config, call history, and sign-in files live in `~/.config/Jio-Join Client/` (or `$XDG_CONFIG_HOME/Jio-Join Client/`), written with `0600` permissions.
- Redacted logs live in `~/.config/Jio-Join Client/logs/app.log`.
