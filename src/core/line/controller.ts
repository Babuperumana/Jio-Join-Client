import type { LineState } from "@shared/types";
import { type Backend, fetchCredentials } from "../backend";
import type { EngineEvent } from "../engine/protocol";
import { log } from "../logger";
import { provisioningRefusal, registrationFailure, routerFailure } from "../reasons";
import { discoverRouter } from "../router/discovery";
import { RouterHttpError } from "../router/http";
import { type ProvisionedLine, buildSipAccount, numberFromIdentity } from "../router/provisioning";
import type { StateStore } from "../store/state";
import type { Vault } from "../store/vault";
import { type LineEffect, type LineEvent, SIGNED_OUT, reduceLine } from "./machine";

const REGISTER_DEADLINE_MS = 45_000;

interface Deps {
  backend: Backend;
  store: StateStore;
  vault: Vault;
  hasActiveCall(): boolean;
  onOtpChallenge(session: { cookie: string; sentTo: string; address: string }): void;
  onNotAuthorised(address: string): void;
}

export class LineController {
  private state: LineState = SIGNED_OUT;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private deadline: ReturnType<typeof setTimeout> | null = null;
  private attemptId = 0;
  private pendingNetworkChange = false;
  private pendingFailure: string | null = null;
  private line: ProvisionedLine | null = null;

  constructor(private readonly deps: Deps) {}

  get status(): LineState["status"] {
    return this.state.status;
  }

  get homeDomain(): string {
    return this.line?.homeDomain ?? "";
  }

  dispatch(event: LineEvent): void {
    const step = reduceLine(this.state, event, { now: Date.now(), random: Math.random() });
    if (step.state !== this.state) {
      this.state = step.state;
      this.deps.store.update({ line: this.state });
      if (event.type !== "phase") {
        log.info("line", `${event.type} → ${this.state.status}${this.state.detail ? `: ${this.state.detail}` : ""}`);
      }
    }
    for (const effect of step.effects) this.run(effect);
  }

  networkChanged(): void {
    if (this.deps.hasActiveCall()) this.pendingNetworkChange = true;
    else this.dispatch({ type: "network-changed" });
  }

  callEnded(): void {
    if (this.deps.hasActiveCall()) return;
    const failure = this.pendingFailure;
    const networkChanged = this.pendingNetworkChange;
    this.pendingFailure = null;
    this.pendingNetworkChange = false;
    if (failure !== null) this.dispatch({ type: "failed", reason: failure });
    else if (networkChanged) this.dispatch({ type: "network-changed" });
  }

  private lineFailed(reason: string): void {
    if (this.state.status === "registered" && this.deps.hasActiveCall()) {
      log.warn("line", `registration lost during a call; reconnecting after it ends: ${reason}`);
      this.pendingFailure = reason;
      return;
    }
    this.dispatch({ type: "failed", reason });
  }

  handleEngineEvent(event: EngineEvent): void {
    if (event.event === "reg") {
      if (event.state === "registered") {
        log.info("line", `registered: ${event.code} ${event.reason}`);
        this.clearDeadline();
        this.pendingFailure = null;
        this.dispatch({ type: "registered" });
      } else if (event.state === "failed") {
        this.clearDeadline();
        log.warn("line", `registration failed: ${event.code} ${event.reason}`);
        this.lineFailed(registrationFailure(event.code, event.reason));
      } else if (event.state === "unregistered") {
        this.lineFailed("The router ended this device's registration.");
      }
    } else if (event.event === "transport") {
      if (event.state === "rejected") {
        this.dispatch({ type: "failed", reason: "The device at the router's address isn't a Jio router." });
      } else if (event.state === "disconnected" && this.state.status === "registered") {
        this.lineFailed("Lost the connection to the router.");
      }
    }
  }

  handleEngineCrash(): void {
    this.clearDeadline();
    this.pendingFailure = null;
    this.dispatch({ type: "failed", reason: "The calling engine stopped unexpectedly." });
  }

  private run(effect: LineEffect): void {
    switch (effect.type) {
      case "start-attempt":
        void this.attempt();
        break;
      case "stop":
        this.attemptId++;
        this.pendingFailure = null;
        this.clearDeadline();
        this.line = null;
        void this.deps.backend.engine.stop();
        break;
      case "schedule-retry":
        this.cancelRetry();
        this.retryTimer = setTimeout(() => this.dispatch({ type: "retry-due" }), effect.delayMs);
        break;
      case "cancel-retry":
        this.cancelRetry();
        break;
    }
  }

  private async attempt(): Promise<void> {
    const id = ++this.attemptId;
    const stale = () => id !== this.attemptId;
    const { backend, store, vault } = this.deps;
    this.clearDeadline();

    try {
      const identity = vault.get();
      if (!identity) {
        this.dispatch({ type: "sign-out" });
        return;
      }

      const discovery = await discoverRouter(backend.discovery, store.get().settings.routerOverride);
      if (stale()) return;
      if (discovery.status !== "found") {
        store.update({ router: null });
        this.dispatch({ type: "failed", reason: discovery.status === "not-found" ? discovery.reason : "" });
        return;
      }
      const router = discovery.router;
      store.update({ router });
      void backend.fetchOntStatus?.(router.address).then((ont) => {
        if (!ont || stale()) return;
        const current = store.get().router;
        if (current?.address === router.address) {
          store.update({ router: { ...current, ont } });
        }
      }).catch(() => {});

      this.dispatch({ type: "phase", phase: "refreshing" });
      const reply = await fetchCredentials(backend, router.address, identity);
      if (stale()) return;
      if (reply.kind === "otp-required") {
        this.deps.onOtpChallenge({ cookie: reply.cookie, sentTo: reply.sentTo, address: router.address });
        this.dispatch({ type: "otp-required" });
        return;
      }
      if (reply.kind === "not-authorised") {
        this.deps.onNotAuthorised(router.address);
        this.dispatch({ type: "otp-required" });
        return;
      }
      if (reply.kind === "rejected") {
        log.warn("line", `credential refresh rejected: ${reply.reason}`);
        this.dispatch({ type: "failed", reason: provisioningRefusal(reply) });
        return;
      }

      const line = reply.line;
      log.addSecret(line.password);
      log.addSecret(line.authUser);
      log.addSecret(line.homeDomain);
      log.addSecret(line.realm);
      log.addSecret(numberFromIdentity(line.publicIdentity));
      log.addSecret(line.instanceId);
      log.addSecret(line.psoltid);

      this.dispatch({ type: "phase", phase: "registering" });
      const localAddress = await backend.localAddressFor(router.address);
      if (stale()) return;
      const hello = await backend.engine.start();
      if (stale()) {
        void backend.engine.stop();
        return;
      }
      store.update({
        engine: { ready: true, version: hello.engine, codecs: hello.codecs, error: "" },
      });
      const { inputDevice, outputDevice } = store.get().settings;
      await backend.engine
        .request("setDevices", { input: inputDevice, output: outputDevice })
        .catch((err) => {
          log.warn("line", `couldn't apply saved audio devices: ${err instanceof Error ? err.message : String(err)}`);
        });
      if (stale()) return;
      this.deadline = setTimeout(() => {
        if (!stale()) this.dispatch({ type: "failed", reason: "The router didn't answer in time." });
      }, REGISTER_DEADLINE_MS);
      this.line = line;
      await backend.engine.request("register", buildSipAccount(line, router.address, localAddress));
      if (stale()) return;
    } catch (error) {
      if (stale()) return;
      const message = error instanceof Error ? error.message : String(error);
      log.warn("line", `attempt failed: ${message}`);
      if (!(error instanceof RouterHttpError) && !backend.engine.running) {
        this.deps.store.update({
          engine: { ready: false, version: "", codecs: [], error: message },
        });
      }
      this.dispatch({ type: "failed", reason: describeFailure(error) });
    }
  }

  private cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private clearDeadline(): void {
    if (this.deadline) clearTimeout(this.deadline);
    this.deadline = null;
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof RouterHttpError) return routerFailure(error.code);
  if (error instanceof Error && /engine/.test(error.message)) {
    return "The calling engine couldn't start.";
  }
  return "Couldn't connect to the router.";
}
