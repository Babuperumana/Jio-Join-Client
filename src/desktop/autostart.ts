import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app } from "electron";

const LINUX_ENTRY = join(homedir(), ".config", "autostart", "jio-join-client.desktop");

export function setLaunchAtLogin(enabled: boolean): void {
  if (!app.isPackaged) return;
  if (!enabled) {
    rmSync(LINUX_ENTRY, { force: true });
    return;
  }
  const executable = process.env.APPIMAGE ?? process.execPath;
  mkdirSync(join(LINUX_ENTRY, ".."), { recursive: true });
  writeFileSync(
    LINUX_ENTRY,
    [
      "[Desktop Entry]",
      "Type=Application",
      "Name=Jio-Join Client",
      `Exec="${executable}"`,
      "X-GNOME-Autostart-enabled=true",
      "",
    ].join("\n"),
  );
}
