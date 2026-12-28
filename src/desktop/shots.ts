import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserWindow, nativeTheme } from "electron";
import type { AppState } from "@shared/types";
import type { DemoEngine } from "../core/demo/backend";
import { JioJoinService } from "../core/service";
import { startHttpServer } from "../server/http";
import type { Windows } from "./windows";

export async function runScreenshots(context: {
  dir: string;
  windows: Windows;
  service: JioJoinService;
}): Promise<void> {
  const { dir, windows, service } = context;
  const { api, history, store } = service;
  const engine = service.backend.engine as DemoEngine;
  mkdirSync(dir, { recursive: true });

  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const until = async (test: (state: AppState) => boolean, label: string) => {
    for (let waited = 0; waited < 15_000; waited += 50) {
      if (test(store.get())) return;
      await delay(50);
    }
    throw new Error(`screenshots: timed out waiting for ${label}`);
  };
  const main = (): BrowserWindow => {
    const window = windows.mainWindow;
    if (!window) throw new Error("screenshots: no main window");
    return window;
  };
  const js = (code: string, win: BrowserWindow = main()) => win.webContents.executeJavaScript(code, true);
  const clickText = (text: string, win: BrowserWindow = main()) =>
    js(
      `[...document.querySelectorAll('button')].find(b => b.textContent?.trim() === ${JSON.stringify(text)})?.click()`,
      win,
    );

  const shot = async (name: string, window: BrowserWindow = main()) => {
    console.log(`screenshots: ${name}`);
    for (const theme of ["light", "dark"] as const) {
      nativeTheme.themeSource = theme;
      await api.updateSettings({ theme });
      await delay(450);
      window.webContents.invalidate();
      await delay(120);
      const image = await window.webContents.capturePage();
      writeFileSync(join(dir, `${name}-${theme}.png`), image.toPNG());
    }
  };

  await delay(1200);
  main().setSize(820, 600);

  await until((s) => s.onboarding.discovery.status === "found", "router");
  await shot("01-setup-router-found");

  await api.checkDevice("Ubuntu Desktop");
  await api.requestOtp();
  await until((s) => s.onboarding.phase === "otp-sent", "otp sent");
  await api.submitOtp("246810");
  await until((s) => s.account !== null, "account");
  await delay(250);
  await clickText("Start using Jio-Join Client");
  await until((s) => s.line.status === "registered", "registration");
  await delay(300);
  await shot("02-keypad");

  const minute = 60_000;
  const now = Date.now();
  const seed = [
    { kind: "failed", number: "+912240001234", at: now - 26 * minute, durationSec: 0, reason: "Busy" },
    { kind: "incoming", number: "+918012345678", at: now - 25 * minute, durationSec: 312, reason: "" },
    { kind: "missed", number: "+919820012345", at: now - 5 * minute, durationSec: 0, reason: "Missed call" },
    { kind: "outgoing", number: "+912266554433", at: now - 3 * minute, durationSec: 47, reason: "" },
    { kind: "incoming", number: "+919876543210", at: now - 95 * minute, durationSec: 734, reason: "" },
  ] as const;
  for (const entry of seed) history.add({ ...entry, name: "" });

  await api.dial("9876543210");
  await until((s) => s.call?.state === "active", "active call");
  await delay(1600);
  await shot("03-call-active");
  await api.hangup();
  await api.dismissCall();
  await until((s) => s.call === null, "call cleared");

  engine.simulateIncoming("09123456780");
  await until((s) => s.call?.state === "incoming", "incoming call");
  await delay(900);
  const popup = windows.incomingWindow;
  if (popup) await shot("04-incoming-popup", popup);
  await api.hangup();
  await api.dismissCall();
  await until((s) => s.call === null, "call cleared");

  windows.sendToMain("navigate", "recents");
  await delay(300);
  await shot("05-recents");

  windows.sendToMain("navigate", "settings");
  await delay(600);
  await shot("06-settings");

  // Phase 2: Capture Web Portal (Server mode) served via HTTP + SSE
  console.log("screenshots: capturing Web Portal (Server mode)");
  const webData = mkdtempSync(join(tmpdir(), "jiojoin-web-shots-"));
  const webService = await JioJoinService.create({
    mode: "server",
    version: "1.0.0",
    demo: true,
    dataDir: webData,
  });
  const server = await startHttpServer(webService, {
    host: "127.0.0.1",
    port: 0,
    webRoot: join(process.cwd(), "out", "web"),
  });
  webService.store.update({ serverUrl: server.url });
  webService.start();

  const webWin = new BrowserWindow({
    width: 960,
    height: 640,
    show: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  try {
    await webWin.loadURL(server.url);
    await delay(1000);
    for (let i = 0; i < 40; i++) {
      if (webService.store.get().onboarding.discovery.status === "found") break;
      await delay(100);
    }
    await webService.api.checkDevice("Home Linux Server");
    await webService.api.requestOtp();
    await webService.api.submitOtp("246810");
    for (let i = 0; i < 40; i++) {
      if (webService.store.get().line.status === "registered") break;
      await delay(100);
    }
    await delay(300);
    await clickText("Start using Jio-Join Client", webWin);
    await delay(400);

    const captureWeb = async (filename: string, theme: "light" | "dark") => {
      nativeTheme.themeSource = theme;
      await webService.api.updateSettings({ theme });
      await delay(450);
      webWin.webContents.invalidate();
      await delay(120);
      const image = await webWin.webContents.capturePage();
      writeFileSync(join(dir, filename), image.toPNG());
    };

    await captureWeb("web-01-keypad-dark.png", "dark");
    await captureWeb("web-01-keypad-light.png", "light");

    await clickText("Settings", webWin);
    await delay(500);
    await captureWeb("web-02-settings-dark.png", "dark");
    await captureWeb("web-02-settings-light.png", "light");
  } finally {
    webWin.destroy();
    await webService.shutdown();
    await server.close();
    rmSync(webData, { recursive: true, force: true });
  }
}
