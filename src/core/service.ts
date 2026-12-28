import { homedir, hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  type Api,
  type ApiEvents,
  type AudioDevices,
  type CallInfo,
  DEFAULT_SETTINGS,
  type MainView,
  type RuntimeMode,
  type Settings,
} from "@shared/types";
import { type Backend, dewhitelistDevice } from "./backend";
import { CallsController } from "./calls/controller";
import { createDemoBackend } from "./demo/backend";
import { buildDiagnostics } from "./diagnostics";
import { EngineProcess } from "./engine/process";
import { LineController } from "./line/controller";
import { SIGNED_OUT } from "./line/machine";
import { log } from "./logger";
import { INITIAL_ONBOARDING, OnboardingController } from "./onboarding";
import { resolveDataDir, resolveEngineBinary } from "./paths";
import { discoverRouter, localAddressFor, systemDiscoveryDeps } from "./router/discovery";
import { routerRequest } from "./router/http";
import {
  fetchOntStatus,
  getRouterCallWaiting,
  listRouterBlockedContacts,
  mutateRouterBlockedContact,
  setRouterCallWaiting,
} from "./router/status";
import { readJson, writeJson } from "./store/files";
import { HistoryStore } from "./store/history";
import { StateStore } from "./store/state";
import { Vault, type VaultCryptoAdapter } from "./store/vault";

export interface ServiceHooks {
  onIncoming?(call: CallInfo): void;
  onCallOver?(call: CallInfo): void;
  onSettingsSaved?(patch: Partial<Settings>, next: Settings): void;
  onShowMainWindow?(view?: MainView): void;
  onExportDiagnostics?(report: string, defaultFilename: string): Promise<{ ok: boolean; path?: string; error?: string }>;
}

export interface ServiceOptions {
  mode: RuntimeMode;
  version: string;
  demo?: boolean;
  dataDir?: string;
  appRoot?: string;
  serverUrl?: string;
  vaultCrypto?: VaultCryptoAdapter;
  keychainNotice?: string;
  hooks?: ServiceHooks;
}

export type ServiceEventListener = <K extends keyof ApiEvents>(event: K, payload: ApiEvents[K]) => void;

export class JioJoinService {
  readonly dataDir: string;
  readonly store: StateStore;
  readonly history: HistoryStore;
  readonly backend: Backend;
  readonly line: LineController;
  readonly calls: CallsController;
  readonly onboarding: OnboardingController;
  readonly api: Api;
  private readonly listeners = new Set<ServiceEventListener>();
  private stopNetworkWatch: (() => void) | null = null;
  private idleStart: Promise<void> | null = null;

  private constructor(
    dataDir: string,
    vault: Vault,
    store: StateStore,
    history: HistoryStore,
    backend: Backend,
    options: ServiceOptions,
  ) {
    this.dataDir = dataDir;
    this.store = store;
    this.history = history;
    this.backend = backend;

    this.onboarding = new OnboardingController({
      backend,
      store,
      vault,
      onAuthorised: () => this.line.dispatch({ type: "sign-in" }),
    });

    this.calls = new CallsController({
      backend,
      store,
      history,
      homeDomain: () => (this.line.status === "registered" ? this.line.homeDomain : ""),
      onIncoming: (call) => options.hooks?.onIncoming?.(call),
      onCallOver: (call) => {
        this.line.callEnded();
        options.hooks?.onCallOver?.(call);
      },
    });

    this.line = new LineController({
      backend,
      store,
      vault,
      hasActiveCall: () => this.calls.active,
      onOtpChallenge: (challenge) => this.onboarding.adoptChallenge(challenge),
      onNotAuthorised: () => this.onboarding.needsConfirmation(),
    });

    backend.engine.onEvent = (event) => {
      if (event.event === "level") {
        this.emit("level", { mic: event.mic, speaker: event.speaker });
        return;
      }
      if (event.event === "devicesChanged") {
        this.emit("devicesChanged", undefined);
        return;
      }
      this.line.handleEngineEvent(event);
      this.calls.handleEngineEvent(event);
    };
    backend.engine.onCrash = () => {
      this.calls.handleEngineStopped({ text: "The call was cut off", failed: true });
      this.line.handleEngineCrash();
    };
    backend.engine.onStop = () => {
      this.calls.handleEngineStopped({ text: "Call ended", failed: false });
    };

    store.subscribe((next) => this.emit("state", next));

    const saveSettings = (patch: Partial<Settings>) => {
      const next = { ...store.get().settings, ...patch };
      writeJson(join(this.dataDir, "settings.json"), next);
      store.update({ settings: next });
      options.hooks?.onSettingsSaved?.(patch, next);
    };

    const startIdleEngine = async (): Promise<void> => {
      if (this.line.status === "connecting") {
        throw new Error("The calling engine is connecting; try again in a moment.");
      }
      if (this.idleStart) return this.idleStart;
      this.idleStart = (async () => {
        const hello = await backend.engine.start();
        store.update({ engine: { ready: true, version: hello.engine, codecs: hello.codecs, error: "" } });
        const { inputDevice, outputDevice } = store.get().settings;
        await backend.engine.request("setDevices", { input: inputDevice, output: outputDevice }).catch(() => {});
      })();
      try {
        await this.idleStart;
      } finally {
        this.idleStart = null;
      }
    };

    const engineAction = async (cmd: string, params: Record<string, unknown> = {}) => {
      try {
        if (!backend.engine.running) await startIdleEngine();
        await backend.engine.request(cmd, params);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "The calling engine isn't available." };
      }
    };

    this.api = {
      getState: async () => store.get(),
      discover: () => this.onboarding.discover(),
      checkDevice: (name) => this.onboarding.checkDevice(String(name).slice(0, 64)),
      requestOtp: () => this.onboarding.requestOtp(),
      submitOtp: (code) => this.onboarding.submitOtp(String(code).slice(0, 16)),
      cancelOnboarding: async () => this.onboarding.cancel(),

      reconnect: async () => this.line.dispatch({ type: "connect" }),
      disconnect: async () => this.line.dispatch({ type: "disconnect" }),

      dial: (number) => this.calls.dial(String(number).slice(0, 64)),
      answer: () => this.calls.answer(),
      answerSecondary: () => this.calls.answerSecondary(),
      declineSecondary: () => this.calls.declineSecondary(),
      swapCalls: () => this.calls.swapCalls(),
      hangup: () => this.calls.hangup(),
      setMuted: (muted) => this.calls.setMuted(muted === true),
      setHold: (held) => this.calls.setHold(held === true),
      sendDtmf: (digits) => this.calls.sendDtmf(String(digits)),
      dismissCall: async () => this.calls.dismiss(),

      getCallWaiting: async () => {
        if (options.demo) return { ok: true, enabled: true };
        const addr = store.get().router?.address ?? "";
        const id = vault.get()?.deviceId ?? "";
        if (!addr || !id) return { ok: false, error: "Not connected to a router." };
        return getRouterCallWaiting(addr, id);
      },
      setCallWaiting: async (enabled) => {
        if (options.demo) return { ok: true, enabled: enabled === true };
        const addr = store.get().router?.address ?? "";
        const id = vault.get()?.deviceId ?? "";
        if (!addr || !id) return { ok: false, error: "Not connected to a router." };
        return setRouterCallWaiting(addr, id, enabled === true);
      },
      listBlockedContacts: async () => {
        if (options.demo) return { ok: true, contacts: [] };
        const addr = store.get().router?.address ?? "";
        const id = vault.get()?.deviceId ?? "";
        if (!addr || !id) return { ok: false, error: "Not connected to a router." };
        return listRouterBlockedContacts(addr, id);
      },
      blockContact: async (number) => {
        if (options.demo) return { ok: true };
        const addr = store.get().router?.address ?? "";
        const id = vault.get()?.deviceId ?? "";
        if (!addr || !id) return { ok: false, error: "Not connected to a router." };
        return mutateRouterBlockedContact(addr, id, "add", String(number).slice(0, 32));
      },
      unblockContact: async (number) => {
        if (options.demo) return { ok: true };
        const addr = store.get().router?.address ?? "";
        const id = vault.get()?.deviceId ?? "";
        if (!addr || !id) return { ok: false, error: "Not connected to a router." };
        return mutateRouterBlockedContact(addr, id, "del", String(number).slice(0, 32));
      },

      listHistory: async () => history.list(),
      deleteHistory: async (id) => history.remove(String(id)),
      clearHistory: async () => history.clear(),
      markMissedSeen: async () => history.markMissedSeen(),

      listAudioDevices: async () => {
        const { inputDevice, outputDevice } = store.get().settings;
        try {
          if (!backend.engine.running) await startIdleEngine();
          const reply = await backend.engine.request<{
            devices: { name: string; inputs: number; outputs: number; transport?: string; sampleRate?: number }[];
          }>("devices");
          return {
            devices: reply.devices.map((d) => ({
              name: d.name,
              input: d.inputs > 0,
              output: d.outputs > 0,
              transport: d.transport,
              sampleRate: d.sampleRate,
            })),
            input: inputDevice,
            output: outputDevice,
          } satisfies AudioDevices;
        } catch {
          return { devices: [], input: inputDevice, output: outputDevice };
        }
      },
      setAudioDevices: async (devices) => {
        const patch: Partial<Settings> = {};
        if (typeof devices?.input === "string") patch.inputDevice = devices.input;
        if (typeof devices?.output === "string") patch.outputDevice = devices.output;
        saveSettings(patch);
        return engineAction("setDevices", { input: patch.inputDevice, output: patch.outputDevice });
      },
      setMeter: async (on) => {
        if (on === true && !(await backend.ensureMicrophone())) {
          return { ok: false, error: "Microphone access is turned off." };
        }
        if (on !== true && !backend.engine.running) return { ok: true };
        return engineAction("meter", { on: on === true });
      },
      playTestTone: () => engineAction("testTone"),

      updateSettings: async (patch) => {
        const clean: Partial<Settings> = {};
        if (typeof patch?.launchAtLogin === "boolean") clean.launchAtLogin = patch.launchAtLogin;
        if (typeof patch?.startHidden === "boolean") clean.startHidden = patch.startHidden;
        if (typeof patch?.routerOverride === "string") clean.routerOverride = patch.routerOverride.trim().slice(0, 253);
        if (patch?.theme === "system" || patch?.theme === "light" || patch?.theme === "dark") clean.theme = patch.theme;
        saveSettings(clean);
        if (clean.routerOverride !== undefined && store.get().account) this.line.dispatch({ type: "connect" });
      },

      signOut: async (signOutOptions) => {
        const releaseSlot = signOutOptions?.releaseSlot === true;
        const storedIdentity = vault.get();
        const routerAddress = store.get().router?.address ?? "";
        await this.calls.hangup();
        this.line.dispatch({ type: "sign-out" });
        await backend.engine.stop();

        let warning = "";
        if (releaseSlot && storedIdentity) {
          let target = routerAddress;
          if (!target) {
            const discovery = await discoverRouter(backend.discovery, store.get().settings.routerOverride);
            if (discovery.status === "found") target = discovery.router.address;
          }
          if (target) {
            try {
              const res = await dewhitelistDevice(backend, target, storedIdentity);
              if (!res.ok) warning = `Signed out locally, but the router returned HTTP ${res.status} when freeing the slot.`;
            } catch {
              warning = "Signed out locally, but couldn't reach the router to free this device's slot.";
            }
          } else {
            warning = "Signed out locally, but couldn't reach the router to free this device's slot.";
          }
        }

        await vault.forgetLine();
        history.clear();
        this.onboarding.reset();
        store.update({ account: null, router: null });
        log.info("app", `signed out; line details wiped, device id kept${releaseSlot ? " (requested router slot release)" : ""}`);
        return warning ? { ok: true, error: warning } : { ok: true };
      },

      exportDiagnostics: async () => {
        const report = buildDiagnostics(store.get(), history.list(), log);
        const defaultFilename = `jio-join-client-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`;
        if (options.hooks?.onExportDiagnostics) {
          return options.hooks.onExportDiagnostics(report, defaultFilename);
        }
        return { ok: true, content: report };
      },

      showMainWindow: async (view) => {
        options.hooks?.onShowMainWindow?.(view);
      },
    };
  }

  static async create(options: ServiceOptions): Promise<JioJoinService> {
    const demo = options.demo === true;
    const dataDir = resolveDataDir(demo, options.dataDir);
    log.setFile(join(dataDir, "logs", "app.log"));
    log.addSecret(homedir());
    log.info("app", `starting ${options.version} (${options.mode})${demo ? " [demo]" : ""}`);

    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      ...readJson<Partial<Settings>>(join(dataDir, "settings.json"), {}),
    };

    const vault = demo
      ? Vault.inMemory()
      : await Vault.open(join(dataDir, "account.bin"), join(dataDir, "account.json"), options.vaultCrypto);
    if (!demo && (await vault.adoptImport(join(dataDir, "import-device.json")))) {
      log.info("app", "imported a device id; onboarding will try it before asking for a code");
    }
    const stored = vault.get();
    let keychainNotice = options.keychainNotice ?? "";
    if (!keychainNotice && vault.unreadable) {
      keychainNotice =
        "Your saved sign-in couldn't be read because the system keyring refused access. If you allow Jio-Join Client in the keyring and restart, it will be used again.";
    }
    if (stored) {
      log.addSecret(stored.deviceId);
      log.addSecret(stored.deviceName);
      log.addSecret(stored.number);
      log.addSecret(stored.number.replace(/\D/g, ""));
    }

    const store = new StateStore({
      platform: "linux",
      mode: options.mode,
      version: options.version,
      demo,
      defaultDeviceName: demo
        ? "Linux Demo"
        : hostname().replace(/\.(local|lan|home)$/i, "").slice(0, 32) || "Linux",
      account: stored?.onboarded ? { deviceName: stored.deviceName, number: stored.number } : null,
      onboarding: keychainNotice ? { ...INITIAL_ONBOARDING, notice: keychainNotice } : INITIAL_ONBOARDING,
      line: SIGNED_OUT,
      router: null,
      call: null,
      secondaryCall: null,
      missedCount: 0,
      settings,
      engine: { ready: false, version: "", codecs: [], error: "" },
      storage: vault.secure || demo ? "keychain" : "file",
      serverUrl: options.serverUrl,
    });

    let serviceRef: JioJoinService | null = null;
    const history = new HistoryStore(join(dataDir, "history.json"), (entries) => {
      serviceRef?.emit("history", entries);
      store.update({ missedCount: history.missedCount() });
    });
    store.update({ missedCount: history.missedCount() });

    const backend: Backend = demo
      ? createDemoBackend(stored?.deviceId)
      : {
          discovery: systemDiscoveryDeps,
          request: routerRequest,
          localAddressFor,
          fetchOntStatus,
          engine: new EngineProcess(resolveEngineBinary(options.appRoot)),
          ensureMicrophone: async () => true,
        };

    const service = new JioJoinService(dataDir, vault, store, history, backend, options);
    serviceRef = service;
    return service;
  }

  start(): void {
    this.stopNetworkWatch = watchLinuxNetwork(() => this.line.networkChanged());
    if (this.store.get().account) {
      this.line.dispatch({ type: "sign-in" });
    } else {
      void this.onboarding.discover();
    }
  }

  async shutdown(): Promise<void> {
    this.stopNetworkWatch?.();
    this.stopNetworkWatch = null;
    this.line.dispatch({ type: "disconnect" });
    await this.backend.engine.stop();
  }

  onEvent(listener: ServiceEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit<K extends keyof ApiEvents>(event: K, payload: ApiEvents[K]): void {
    for (const listener of this.listeners) listener(event, payload);
  }
}

/**
 * Watches local IPv4 addresses and wall-clock jumps (system sleep/suspend)
 * without requiring Electron's powerMonitor, so Linux Server mode recovers too.
 */
function watchLinuxNetwork(onChange: () => void): () => void {
  const snapshot = () =>
    Object.values(networkInterfaces())
      .flat()
      .filter((address) => address && !address.internal && address.family === "IPv4")
      .map((address) => address?.address)
      .sort()
      .join(",");

  let last = snapshot();
  let lastWall = Date.now();
  let debounce: ReturnType<typeof setTimeout> | null = null;
  const trigger = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(onChange, 2000);
  };

  const timer = setInterval(() => {
    const nowWall = Date.now();
    const drift = nowWall - lastWall;
    lastWall = nowWall;
    if (drift > 20_000) {
      log.info("network", "system woke from sleep");
      trigger();
      return;
    }
    const now = snapshot();
    if (now !== last) {
      last = now;
      log.info("network", "addresses changed");
      trigger();
    }
  }, 5000);
  timer.unref();

  return () => {
    clearInterval(timer);
    if (debounce) clearTimeout(debounce);
  };
}
