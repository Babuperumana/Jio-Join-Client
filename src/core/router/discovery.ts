import { execFile } from "node:child_process";
import dgram from "node:dgram";
import dns from "node:dns/promises";
import { isIPv4 } from "node:net";
import type { DiscoveryState, RouterSource } from "@shared/types";
import { log } from "../logger";
import { type RouterFailureCode, RouterHttpError, routerRequest } from "./http";
import { isPrivateIPv4 } from "./net";
import { ROUTER_HOSTNAME } from "./provisioning";

export type ProbeResult = { ok: true; server: string } | { ok: false; reason: string };

export interface DiscoveryDeps {
  resolve4(hostname: string): Promise<string[]>;
  gateway4(): Promise<string | null>;
  mdns?(): Promise<string[]>;
  fallbacks?: readonly string[];
  probe(address: string): Promise<ProbeResult>;
}

interface Candidate {
  address: string;
  source: RouterSource;
}

export async function discoverRouter(deps: DiscoveryDeps, override = ""): Promise<DiscoveryState> {
  const candidates: Candidate[] = [];
  const add = (address: string, source: RouterSource) => {
    if (isPrivateIPv4(address) && !candidates.some((c) => c.address === address)) {
      candidates.push({ address, source });
    }
  };

  const manual = override.trim();
  if (manual !== "") {
    if (isIPv4(manual)) add(manual, "manual");
    else for (const address of await deps.resolve4(manual)) add(address, "manual");
    if (candidates.length === 0) {
      return {
        status: "not-found",
        reason: "The router address in Settings isn't a device on your local network.",
        tried: [manual],
      };
    }
  } else {
    for (const address of await deps.resolve4(ROUTER_HOSTNAME)) add(address, "dns");
    const gateway = await deps.gateway4();
    if (gateway) add(gateway, "gateway");
    if (candidates.length === 0 && !deps.mdns && !deps.fallbacks?.length) {
      return {
        status: "not-found",
        reason:
          "Couldn't find the router: its name didn't resolve and this computer has no default gateway. Check that you're connected to the Jio router's network.",
        tried: [],
      };
    }
  }

  let lastReason = "";
  const tryCandidates = async (list: Candidate[]): Promise<DiscoveryState | null> => {
    for (const candidate of list) {
      const result = await deps.probe(candidate.address);
      if (result.ok) {
        return { status: "found", router: { ...candidate, server: result.server } };
      }
      lastReason = result.reason;
    }
    return null;
  };

  const primary = await tryCandidates(candidates);
  if (primary) return primary;

  if (manual === "") {
    const extra: Candidate[] = [];
    const addExtra = (address: string, source: RouterSource) => {
      if (
        isPrivateIPv4(address) &&
        !candidates.some((c) => c.address === address) &&
        !extra.some((c) => c.address === address)
      ) {
        const candidate = { address, source };
        candidates.push(candidate);
        extra.push(candidate);
      }
    };
    if (deps.mdns) {
      for (const address of await deps.mdns()) addExtra(address, "mdns");
    }
    const fromMdns = await tryCandidates(extra);
    if (fromMdns) return fromMdns;

    const fallbacks: Candidate[] = [];
    for (const address of deps.fallbacks ?? []) {
      if (isPrivateIPv4(address) && !candidates.some((c) => c.address === address)) {
        const candidate: Candidate = { address, source: "fallback" };
        candidates.push(candidate);
        fallbacks.push(candidate);
      }
    }
    const fromFallback = await tryCandidates(fallbacks);
    if (fromFallback) return fromFallback;
  }

  if (candidates.length === 0) {
    return {
      status: "not-found",
      reason:
        "Couldn't find the router: its name didn't resolve and this computer has no default gateway. Check that you're connected to the Jio router's network.",
      tried: [],
    };
  }
  return {
    status: "not-found",
    reason: lastReason || "No Jio router answered on this network.",
    tried: candidates.map((c) => c.address),
  };
}

const OWN_ROUTER_HINT =
  "If you use your own Wi-Fi router or mesh, connect to the Jio router's network, or enter its address in Settings.";

export function probeFailure(address: string, code: RouterFailureCode): string {
  switch (code) {
    case "bad-certificate":
      return `The device at ${address} isn't a Jio router. ${OWN_ROUTER_HINT}`;
    case "refused":
      return `Something answered at ${address}, but no Jio calling service is running there. If the Jio router just restarted, wait a minute. ${OWN_ROUTER_HINT}`;
    case "timeout":
      return `Nothing answered at ${address}. If the Jio router just restarted, wait a minute and try again.`;
    case "unreachable":
    case "not-private":
      return `Couldn't reach ${address} from this machine.`;
    case "bad-reply":
      return `The device at ${address} sent a reply this app couldn't read.`;
    default: {
      const unhandled: never = code;
      return unhandled;
    }
  }
}

export async function probeRouter(address: string): Promise<ProbeResult> {
  try {
    const response = await routerRequest({ address, method: "HEAD", path: "/", timeoutMs: 10_000 });
    const server = response.headers.server;
    return { ok: true, server: typeof server === "string" ? server : "" };
  } catch (error) {
    log.warn("discovery", `probe of ${address} failed: ${error instanceof Error ? error.message : String(error)}`);
    if (error instanceof RouterHttpError) return { ok: false, reason: probeFailure(address, error.code) };
    return { ok: false, reason: `Couldn't reach ${address} from this machine.` };
  }
}

const JIO_MDNS_SERVICES = ["_iduap._tcp", "_wifiMeshAP._tcp"] as const;
const STOCK_JIO_FALLBACKS = ["192.168.29.1", "192.168.31.1"] as const;

/** Linux Avahi mDNS lookup (best-effort; skipped cleanly if avahi-browse is absent). */
async function linuxMdnsCandidates(): Promise<string[]> {
  const addresses: string[] = [];
  await Promise.all(
    JIO_MDNS_SERVICES.map(
      (service) =>
        new Promise<void>((resolve) => {
          execFile(
            "avahi-browse",
            ["-r", "-p", "-t", service],
            { timeout: 1500 },
            (error, stdout) => {
              if (error || !stdout) {
                resolve();
                return;
              }
              for (const line of stdout.split(/\r?\n/)) {
                if (!line.startsWith("=")) continue;
                const fields = line.split(";");
                const addr = fields[7]?.trim() ?? "";
                if (isPrivateIPv4(addr) && !addresses.includes(addr)) {
                  addresses.push(addr);
                }
              }
              resolve();
            },
          );
        }),
    ),
  );
  return addresses;
}

/** Linux gateway lookup: `ip -4 route show default` first, falling back to `default-gateway`. */
async function linuxGateway(): Promise<string | null> {
  const fromIpRoute = await new Promise<string | null>((resolve) => {
    execFile("ip", ["-4", "route", "show", "default"], { timeout: 2000 }, (error, stdout) => {
      if (error || !stdout) {
        resolve(null);
        return;
      }
      const match = /\bvia\s+(\d+\.\d+\.\d+\.\d+)/.exec(stdout);
      const addr = match?.[1] ?? "";
      resolve(isIPv4(addr) ? addr : null);
    });
  });
  if (fromIpRoute) return fromIpRoute;
  try {
    const { gateway4async } = await import("default-gateway");
    return (await gateway4async()).gateway;
  } catch {
    return null;
  }
}

async function timed<T>(label: string, run: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    return await run();
  } finally {
    log.info("discovery", `${label} took ${Math.round(performance.now() - started)} ms`);
  }
}

export const systemDiscoveryDeps: DiscoveryDeps = {
  resolve4: (hostname) =>
    timed("name lookup", async () => {
      try {
        const records = await dns.lookup(hostname, { family: 4, all: true });
        return records.map((record) => record.address);
      } catch {
        return [];
      }
    }),
  gateway4: () => timed("gateway lookup", linuxGateway),
  mdns: () => timed("avahi lookup", linuxMdnsCandidates),
  fallbacks: STOCK_JIO_FALLBACKS,
  probe: (address) => timed("router probe", () => probeRouter(address)),
};

export function localAddressFor(routerAddress: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    socket.once("error", (error) => {
      socket.close();
      reject(error);
    });
    socket.connect(9, routerAddress, () => {
      const { address } = socket.address();
      socket.close();
      resolve(address);
    });
  });
}
