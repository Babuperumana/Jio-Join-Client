import { type ChildProcess, spawn } from "node:child_process";
import { log } from "../logger";
import { ENGINE_PROTOCOL, type EngineEvent, type EngineHello, EngineError, EngineProtocol, LineSplitter } from "./protocol";

export interface Engine {
  start(): Promise<EngineHello>;
  stop(): Promise<void>;
  request<T = Record<string, unknown>>(
    cmd: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T>;
  readonly running: boolean;
  onEvent: (event: EngineEvent) => void;
  onCrash: () => void;
  onStop: () => void;
}

const READY_TIMEOUT_MS = 15_000;

export class EngineProcess implements Engine {
  private child: ChildProcess | null = null;
  private protocol: EngineProtocol | null = null;
  private stopping = false;
  private stopPromise: Promise<void> | null = null;
  private startGeneration = 0;
  onEvent: (event: EngineEvent) => void = () => {};
  onCrash: () => void = () => {};
  onStop: () => void = () => {};

  constructor(private readonly binaryPath: string) {}

  get running(): boolean {
    return this.child !== null;
  }

  async start(): Promise<EngineHello> {
    const gen = ++this.startGeneration;
    await this.stop();
    if (gen !== this.startGeneration) {
      throw new EngineError("the calling engine start was superseded");
    }
    this.stopping = false;

    const child = spawn(this.binaryPath, [], { stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;

    let onReady: () => void = () => {};
    let onFailed: (error: Error) => void = () => {};
    const ready = new Promise<void>((resolve, reject) => {
      onReady = resolve;
      onFailed = reject;
    });
    const readyTimer = setTimeout(
      () => onFailed(new EngineError("the calling engine did not start")),
      READY_TIMEOUT_MS,
    );

    const protocol = new EngineProtocol(
      (line) => {
        if (child.stdin?.writable) child.stdin.write(line);
      },
      (event) => {
        if (event.event === "ready") onReady();
        else if (event.event === "fatal") onFailed(new EngineError(event.error));
        else if (this.child === child) this.onEvent(event);
      },
    );
    this.protocol = protocol;

    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => protocol.receive(chunk));
    const stderr = new LineSplitter();
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      for (const line of stderr.push(chunk)) {
        const level = Number(line[0]);
        const text = line.replace(/^\d\s+/, "").trim();
        if (level <= 2) log.warn("engine", text);
        else log.info("engine", text);
      }
    });
    child.stdin?.on("error", () => {});
    child.once("error", (error) => {
      onFailed(new EngineError(`the calling engine could not start (${error.message})`));
    });
    child.once("exit", (code, signal) => {
      protocol.close();
      onFailed(new EngineError("the calling engine stopped while starting"));
      if (this.child !== child) return;
      this.child = null;
      this.protocol = null;
      if (!this.stopping) {
        log.error("engine", `exited unexpectedly (code ${code ?? "none"}, signal ${signal ?? "none"})`);
        this.onCrash();
      }
    });

    try {
      await ready;
      if (this.child !== child || gen !== this.startGeneration) {
        throw new EngineError("the calling engine start was superseded");
      }
      const hello = await protocol.request<EngineHello>("hello");
      if (this.child !== child || gen !== this.startGeneration) {
        throw new EngineError("the calling engine start was superseded");
      }
      if (hello.protocol !== ENGINE_PROTOCOL) {
        throw new EngineError("the calling engine is a different version from the app");
      }
      log.info("engine", `ready: ${hello.engine}, PJSIP ${hello.pjsip}, codecs ${hello.codecs.join(" ")}`);
      return hello;
    } catch (error) {
      if (this.child === child) await this.stop();
      throw error;
    } finally {
      clearTimeout(readyTimer);
    }
  }

  request<T = Record<string, unknown>>(
    cmd: string,
    params: Record<string, unknown> = {},
    timeoutMs?: number,
  ): Promise<T> {
    if (!this.protocol) return Promise.reject(new EngineError("the calling engine is not running"));
    return this.protocol.request<T>(cmd, params, timeoutMs);
  }

  async stop(): Promise<void> {
    const child = this.child;
    const protocol = this.protocol;
    if (!child) {
      if (this.stopPromise) await this.stopPromise;
      return;
    }
    this.startGeneration++;
    this.stopping = true;
    this.child = null;
    this.protocol = null;
    this.onStop();

    const finish = (async () => {
      const exited = new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve();
        else child.once("exit", () => resolve());
      });
      protocol?.request("quit", {}, 1500).catch(() => {});
      const timer = setTimeout(() => child.kill(), 4000);
      await exited;
      clearTimeout(timer);
      protocol?.close();
    })();
    this.stopPromise = finish;
    try {
      await finish;
    } finally {
      if (this.stopPromise === finish) this.stopPromise = null;
    }
  }
}
