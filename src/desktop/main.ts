import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  Menu,
  type MenuItemConstructorOptions,
  Notification,
  app,
  dialog,
  ipcMain,
  nativeTheme,
  powerMonitor,
  safeStorage,
} from "electron";
import { formatNumber } from "@shared/phone";
import { API_METHODS, type MainView } from "@shared/types";
import { resolveDataDir } from "../core/paths";
import { JioJoinService } from "../core/service";
import type { VaultCryptoAdapter } from "../core/store/vault";
import { setLaunchAtLogin } from "./autostart";
import { AppTray } from "./tray";
import { Windows } from "./windows";

const demo = process.env.JIOJOIN_DEMO === "1";
const shotsDir = process.env.JIOJOIN_SHOTS ?? "";

app.setName("Jio-Join Client");
app.setPath("userData", resolveDataDir(demo));

if (shotsDir) {
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
}

if (!app.commandLine.hasSwitch("password-store") && !/kde/i.test(process.env.XDG_CURRENT_DESKTOP ?? "")) {
  app.commandLine.appendSwitch("password-store", "gnome-libsecret");
}

const electronVaultCrypto: VaultCryptoAdapter = {
  async isAvailable() {
    const available = await safeStorage.isAsyncEncryptionAvailable().catch(() => false);
    const weak = safeStorage.getSelectedStorageBackend() === "basic_text";
    return available && !weak;
  },
  encrypt(plain: string) {
    return safeStorage.encryptStringAsync(plain);
  },
  async decrypt(cipher: Buffer) {
    const { result } = await safeStorage.decryptStringAsync(cipher);
    return result;
  },
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(main);
}

async function main(): Promise<void> {
  const windows = new Windows();

  const service = await JioJoinService.create({
    mode: "desktop",
    version: app.getVersion(),
    demo,
    dataDir: app.getPath("userData"),
    appRoot: app.getAppPath(),
    vaultCrypto: electronVaultCrypto,
    hooks: {
      onIncoming: (call) => {
        windows.showIncoming();
        if (Notification.isSupported() && !windows.mainVisibleAndFocused) {
          const notification = new Notification({
            title: "Incoming call",
            body: formatNumber(call.number) || call.name || "Unknown caller",
            silent: true,
          });
          notification.on("click", () => windows.showMain());
          notification.show();
        }
      },
      onCallOver: (call) => {
        windows.hideIncoming();
        if (windows.quitting) return;
        if (call.direction === "incoming" && !call.answeredAt && call.endReason === "Missed call") {
          if (Notification.isSupported() && !windows.mainVisibleAndFocused) {
            const notification = new Notification({
              title: "Missed call",
              body: formatNumber(call.number) || call.name || "Unknown caller",
            });
            notification.on("click", () => windows.showMain("recents"));
            notification.show();
          }
        }
      },
      onSettingsSaved: (patch) => {
        if (patch.launchAtLogin !== undefined) setLaunchAtLogin(patch.launchAtLogin);
        if (patch.theme) nativeTheme.themeSource = patch.theme;
      },
      onShowMainWindow: (view) => windows.showMain(isView(view) ? view : undefined),
      onExportDiagnostics: async (report, defaultFilename) => {
        const win = windows.mainWindow;
        const options = {
          title: "Export diagnostics",
          defaultPath: join(app.getPath("downloads"), defaultFilename),
          filters: [{ name: "Text", extensions: ["txt"] }],
        };
        const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
        if (result.canceled || !result.filePath) return { ok: false };
        try {
          writeFileSync(result.filePath, report);
          return { ok: true, path: result.filePath };
        } catch {
          return { ok: false, error: "Couldn't write the file there." };
        }
      },
    },
  });

  nativeTheme.themeSource = service.store.get().settings.theme;

  const quit = () => {
    windows.quitting = true;
    app.quit();
  };

  const tray = new AppTray({
    open: () => windows.showMain(),
    openRecents: () => windows.showMain("recents"),
    reconnect: () => service.line.dispatch({ type: "connect" }),
    disconnect: () => service.line.dispatch({ type: "disconnect" }),
    quit,
  });

  service.onEvent((event, payload) => {
    if (event === "level") {
      windows.sendToMain("level", payload as Parameters<typeof windows.sendToMain<"level">>[1]);
      return;
    }
    if (event === "state") {
      const state = payload as ReturnType<typeof service.store.get>;
      windows.broadcast("state", state);
      tray.update(state);
      if (state.call?.state !== "incoming") windows.hideIncoming();
      return;
    }
    if (event === "history") {
      windows.broadcast("history", payload as ReturnType<typeof service.history.list>);
      return;
    }
    if (event === "devicesChanged") {
      windows.broadcast("devicesChanged", undefined);
    }
  });
  tray.update(service.store.get());

  for (const method of API_METHODS) {
    ipcMain.handle(`api:${method}`, (event, ...args: unknown[]) => {
      const url = event.senderFrame?.url ?? "";
      const trusted = url.startsWith("file://") || (!app.isPackaged && url.startsWith("http://localhost:"));
      if (!trusted) throw new Error("untrusted sender");
      return (service.api[method] as (...a: unknown[]) => unknown)(...args);
    });
  }

  Menu.setApplicationMenu(buildMenu(windows, quit));

  app.on("second-instance", () => windows.showMain());
  app.on("activate", () => windows.showMain());
  app.on("before-quit", () => {
    windows.quitting = true;
  });
  app.on("window-all-closed", () => {});

  let engineStopped = false;
  app.on("will-quit", (event) => {
    if (engineStopped) return;
    event.preventDefault();
    engineStopped = true;
    tray.destroy();
    void service.shutdown().finally(() => setTimeout(() => app.quit(), 0));
  });

  powerMonitor.on("resume", () => service.line.networkChanged());

  const { account, settings } = service.store.get();
  if (account !== null && settings.startHidden && !shotsDir) windows.createHidden();
  else windows.showMain();

  service.start();

  if (demo && shotsDir) {
    const { runScreenshots } = await import("./shots");
    const watchdog = setTimeout(() => app.exit(2), 120_000);
    try {
      await runScreenshots({ dir: shotsDir, windows, service });
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
    clearTimeout(watchdog);
    quit();
  }
}

function isView(value: unknown): value is MainView {
  return value === "keypad" || value === "recents" || value === "settings";
}

function buildMenu(windows: Windows, quit: () => void): Menu {
  const go = (view: MainView) => () => windows.showMain(view);
  const template: MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: [
        { label: "Settings", accelerator: "Ctrl+,", click: go("settings") },
        { type: "separator" },
        { label: "Quit", accelerator: "Ctrl+Q", click: quit },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Keypad", accelerator: "CmdOrCtrl+1", click: go("keypad") },
        { label: "Recents", accelerator: "CmdOrCtrl+2", click: go("recents") },
        { label: "Settings", accelerator: "CmdOrCtrl+3", click: go("settings") },
        ...(app.isPackaged
          ? []
          : [{ type: "separator" as const }, { role: "reload" as const }, { role: "toggleDevTools" as const }]),
      ],
    },
    { role: "windowMenu" },
  ];
  return Menu.buildFromTemplate(template);
}
