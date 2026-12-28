import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { formatNumber } from "@shared/phone";
import type { Api, AppState, HistoryEntry } from "@shared/types";
import { resolveDataDir } from "../core/paths";

interface CliConfig {
  url: string;
  token: string;
  args: string[];
}

function parseGlobalFlags(argv: string[]): CliConfig {
  let url = process.env.JIOJOIN_SERVER_URL ?? "http://127.0.0.1:8780";
  let token = process.env.JIOJOIN_SERVER_TOKEN ?? "";
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--url" && argv[i + 1]) url = argv[++i]!;
    else if (arg === "--token" && argv[i + 1]) token = argv[++i]!;
    else rest.push(arg);
  }
  if (!token) {
    for (const demo of [false, true]) {
      try {
        const candidate = readFileSync(join(resolveDataDir(demo), "server-token"), "utf8").trim();
        if (candidate) {
          token = candidate;
          break;
        }
      } catch {
        // Ignore missing token file.
      }
    }
  }
  return { url: url.replace(/\/$/, ""), token, args: rest };
}

async function rpc<K extends keyof Api>(
  cfg: CliConfig,
  method: K,
  ...args: Parameters<Api[K]>
): Promise<Awaited<ReturnType<Api[K]>>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
  const response = await fetch(`${cfg.url}/api/rpc/${method}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ args }),
  });
  const payload = (await response.json()) as { ok: boolean; result?: unknown; error?: string };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error ?? `HTTP ${response.status}`);
  }
  return payload.result as Awaited<ReturnType<Api[K]>>;
}

function printStatus(state: AppState): void {
  console.log(`Jio-Join Client ${state.version} (${state.mode}${state.demo ? ", demo" : ""})`);
  console.log(`Line     : ${state.line.status}${state.line.phase ? ` (${state.line.phase})` : ""}${state.line.detail ? ` — ${state.line.detail}` : ""}`);
  console.log(`Number   : ${state.account?.number || "Not paired"}`);
  console.log(`Device   : ${state.account?.deviceName || state.defaultDeviceName} (${state.storage})`);
  console.log(
    `Router   : ${state.router ? `${state.router.address} via ${state.router.source} (${state.router.server || "unknown"})` : "Not found"}`,
  );
  if (state.router?.ont) {
    const ont = state.router.ont;
    console.log(
      `ONT      : ${ont.model || "-"} fw ${ont.firmware || "-"} · IMS ${ont.imsRegistered === null ? "?" : ont.imsRegistered ? "up" : "down"} · IPv6 ${ont.ipv6Available === null ? "?" : ont.ipv6Available ? "up" : "down"}`,
    );
  }
  console.log(
    `Engine   : ${state.engine.ready ? `ready (${state.engine.version}, ${state.engine.codecs.join(", ")})` : state.engine.error || "idle"}`,
  );
  console.log(`Missed   : ${state.missedCount}`);
  if (state.call) {
    const c = state.call;
    console.log(`Call     : [${c.direction}] ${formatNumber(c.number) || c.name || "Unknown"} — ${c.state}${c.muted ? " (muted)" : ""}${c.held ? " (held)" : ""}`);
  }
  if (state.secondaryCall) {
    const s = state.secondaryCall;
    console.log(`2nd Call : [${s.direction}] ${formatNumber(s.number) || s.name || "Unknown"} — ${s.state}`);
  }
}

async function runPairWizard(cfg: CliConfig): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("Searching for Jio router…");
    await rpc(cfg, "discover");
    let state = await rpc(cfg, "getState");
    if (state.onboarding.discovery.status !== "found") {
      const reason =
        state.onboarding.discovery.status === "not-found"
          ? state.onboarding.discovery.reason
          : "Router not found.";
      console.error(`Router discovery failed: ${reason}`);
      const override = (await rl.question("Enter router IP manually (or press Enter to abort): ")).trim();
      if (!override) return;
      await rpc(cfg, "updateSettings", { routerOverride: override });
      await rpc(cfg, "discover");
      state = await rpc(cfg, "getState");
      if (state.onboarding.discovery.status !== "found") {
        console.error("Still couldn't find the Jio router.");
        return;
      }
    }
    const router = state.onboarding.discovery.router;
    console.log(`Found Jio router at ${router.address} (${router.server || router.source})`);
    const rawName = (await rl.question(`Device name [${state.defaultDeviceName}]: `)).trim();
    const deviceName = rawName || state.defaultDeviceName;

    const outcome = await rpc(cfg, "checkDevice", deviceName);
    if (outcome === "done") {
      console.log("Device was already authorised on the router! Connecting…");
      return;
    }
    if (outcome === "retry") {
      state = await rpc(cfg, "getState");
      console.error(state.onboarding.error || "Could not check device.");
      return;
    }

    state = await rpc(cfg, "getState");
    if (state.onboarding.phase !== "otp-sent") {
      const confirm = (await rl.question("Request OTP SMS to the line's registered mobile? [y/N]: ")).trim();
      if (!/^y(es)?$/i.test(confirm)) {
        await rpc(cfg, "cancelOnboarding");
        console.log("Cancelled.");
        return;
      }
      await rpc(cfg, "requestOtp");
      state = await rpc(cfg, "getState");
      if (state.onboarding.phase !== "otp-sent") {
        console.error(state.onboarding.error || "Failed to request OTP.");
        return;
      }
    }

    console.log(`OTP sent to ${state.onboarding.otpSentTo || "registered mobile"}.`);
    const otp = (await rl.question("Enter OTP code: ")).trim();
    await rpc(cfg, "submitOtp", otp);
    state = await rpc(cfg, "getState");
    if (state.account) {
      console.log(`Paired! Line number: ${state.account.number} (${state.account.deviceName})`);
    } else {
      console.error(state.onboarding.error || "OTP verification failed.");
    }
  } finally {
    rl.close();
  }
}

function printHelp(): void {
  console.log(
    [
      "Jio-Join Client CLI (controls jiojoin-daemon)",
      "",
      "Usage: jiojoin-cli [--url <http://...>] [--token <token>] <command> [args]",
      "",
      "Commands:",
      "  status                       Show line, router, ONT and call status",
      "  pair                         Interactive router discovery & OTP pairing",
      "  reconnect | disconnect       Connect or disconnect the SIP line",
      "  dial <number>                Place a call",
      "  answer | hangup              Answer incoming call or end current call",
      "  mute | unmute                Mute or unmute microphone",
      "  hold | resume                Hold or resume active call",
      "  dtmf <digits>                Send DTMF tones (0-9, *, #)",
      "  answer-waiting               Hold primary call & answer waiting call",
      "  decline-waiting              Decline or end secondary call",
      "  swap                         Swap active and held calls",
      "  recents [--missed]           List recent calls",
      "  clear-history                Clear local call history",
      "  call-waiting [on|off]        Get or set router centralized call waiting",
      "  blocked                      List numbers blocked on the router",
      "  block <number>               Block a number on the router",
      "  unblock <number>             Unblock a number on the router",
      "  audio                        List ALSA/PipeWire audio devices",
      "  set-audio [--in N] [--out N] Select audio input/output devices",
      "  diagnostics                  Print redacted diagnostics report",
      "  signout [--release-slot]     Sign out (optionally free router whitelist slot)",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const cfg = parseGlobalFlags(process.argv.slice(2));
  const [cmd, ...rest] = cfg.args;
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  switch (cmd) {
    case "status":
      printStatus(await rpc(cfg, "getState"));
      return;
    case "pair":
      await runPairWizard(cfg);
      return;
    case "reconnect":
      await rpc(cfg, "reconnect");
      console.log("Reconnecting…");
      return;
    case "disconnect":
      await rpc(cfg, "disconnect");
      console.log("Disconnected.");
      return;
    case "dial": {
      const target = rest[0];
      if (!target) throw new Error("Usage: jiojoin-cli dial <number>");
      const res = await rpc(cfg, "dial", target);
      if (!res.ok) throw new Error(res.error ?? "Dial failed");
      console.log(`Dialing ${target}…`);
      return;
    }
    case "answer": {
      const res = await rpc(cfg, "answer");
      if (!res.ok) throw new Error(res.error ?? "Answer failed");
      console.log("Answered.");
      return;
    }
    case "hangup":
      await rpc(cfg, "hangup");
      console.log("Hung up.");
      return;
    case "mute":
      await rpc(cfg, "setMuted", true);
      console.log("Muted.");
      return;
    case "unmute":
      await rpc(cfg, "setMuted", false);
      console.log("Unmuted.");
      return;
    case "hold":
      await rpc(cfg, "setHold", true);
      console.log("Put on hold.");
      return;
    case "resume":
      await rpc(cfg, "setHold", false);
      console.log("Resumed.");
      return;
    case "dtmf": {
      const digits = rest[0];
      if (!digits) throw new Error("Usage: jiojoin-cli dtmf <digits>");
      await rpc(cfg, "sendDtmf", digits);
      console.log(`Sent DTMF: ${digits}`);
      return;
    }
    case "answer-waiting": {
      const res = await rpc(cfg, "answerSecondary");
      if (!res.ok) throw new Error(res.error ?? "Failed");
      console.log("Answered waiting call.");
      return;
    }
    case "decline-waiting":
      await rpc(cfg, "declineSecondary");
      console.log("Declined/ended secondary call.");
      return;
    case "swap": {
      const res = await rpc(cfg, "swapCalls");
      if (!res.ok) throw new Error(res.error ?? "Swap failed");
      console.log("Swapped calls.");
      return;
    }
    case "recents": {
      const missedOnly = rest.includes("--missed");
      const list = (await rpc(cfg, "listHistory")).filter((e: HistoryEntry) => !missedOnly || e.kind === "missed");
      if (list.length === 0) {
        console.log("No matching calls.");
        return;
      }
      for (const entry of list.slice(0, 30)) {
        const when = new Date(entry.at).toLocaleString();
        const num = formatNumber(entry.number) || entry.name || "Unknown";
        const dur = entry.durationSec > 0 ? `${entry.durationSec}s` : entry.reason || entry.kind;
        console.log(`${when}  [${entry.kind.padEnd(8)}]  ${num.padEnd(18)}  ${dur}`);
      }
      return;
    }
    case "clear-history":
      await rpc(cfg, "clearHistory");
      console.log("Call history cleared.");
      return;
    case "call-waiting": {
      const arg = rest[0];
      if (arg === "on" || arg === "off") {
        const res = await rpc(cfg, "setCallWaiting", arg === "on");
        if (!res.ok) throw new Error(res.error ?? "Failed");
        console.log(`Call waiting: ${res.enabled ? "enabled" : "disabled"}`);
      } else {
        const res = await rpc(cfg, "getCallWaiting");
        if (!res.ok) throw new Error(res.error ?? "Failed");
        console.log(`Call waiting: ${res.enabled ? "enabled" : "disabled"}`);
      }
      return;
    }
    case "blocked": {
      const res = await rpc(cfg, "listBlockedContacts");
      if (!res.ok) throw new Error(res.error ?? "Failed");
      if (!res.contacts?.length) console.log("No blocked numbers.");
      else for (const num of res.contacts) console.log(num);
      return;
    }
    case "block": {
      if (!rest[0]) throw new Error("Usage: jiojoin-cli block <number>");
      const res = await rpc(cfg, "blockContact", rest[0]);
      if (!res.ok) throw new Error(res.error ?? "Failed");
      console.log(`Blocked ${rest[0]}.`);
      return;
    }
    case "unblock": {
      if (!rest[0]) throw new Error("Usage: jiojoin-cli unblock <number>");
      const res = await rpc(cfg, "unblockContact", rest[0]);
      if (!res.ok) throw new Error(res.error ?? "Failed");
      console.log(`Unblocked ${rest[0]}.`);
      return;
    }
    case "audio": {
      const audio = await rpc(cfg, "listAudioDevices");
      console.log(`Selected input : ${audio.input || "System default"}`);
      console.log(`Selected output: ${audio.output || "System default"}`);
      for (const dev of audio.devices) {
        const caps = [dev.input ? "in" : "", dev.output ? "out" : ""].filter(Boolean).join("/");
        console.log(`  - ${dev.name} [${caps}]`);
      }
      return;
    }
    case "set-audio": {
      let input: string | undefined;
      let output: string | undefined;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "--in" && rest[i + 1] !== undefined) input = rest[++i]!;
        else if (rest[i] === "--out" && rest[i + 1] !== undefined) output = rest[++i]!;
      }
      const res = await rpc(cfg, "setAudioDevices", { input, output });
      if (!res.ok) throw new Error(res.error ?? "Failed");
      console.log("Audio devices updated.");
      return;
    }
    case "diagnostics": {
      const res = await rpc(cfg, "exportDiagnostics");
      if (!res.ok || !res.content) throw new Error(res.error ?? "Failed");
      console.log(res.content);
      return;
    }
    case "signout": {
      const releaseSlot = rest.includes("--release-slot");
      const res = await rpc(cfg, "signOut", { releaseSlot });
      if (!res.ok) throw new Error(res.error ?? "Sign out failed");
      if (res.error) console.warn(res.error);
      console.log("Signed out.");
      return;
    }
    default:
      throw new Error(`Unknown command: ${cmd}. Run "jiojoin-cli help" for usage.`);
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
