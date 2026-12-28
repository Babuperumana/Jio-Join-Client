import type { RouterOntStatus } from "@shared/types";
import type { Engine } from "./engine/process";
import { log } from "./logger";
import type { DiscoveryDeps } from "./router/discovery";
import type { RouterResponse } from "./router/http";
import {
  type ProvisioningIdentity,
  type ProvisioningReply,
  buildOtpPath,
  buildProvisioningPath,
  parseProvisioningReply,
} from "./router/provisioning";

export interface Backend {
  discovery: DiscoveryDeps;
  request(options: {
    address: string;
    method: "GET" | "HEAD";
    path: string;
    cookie?: string;
  }): Promise<RouterResponse>;
  localAddressFor(routerAddress: string): Promise<string>;
  fetchOntStatus?(routerAddress: string): Promise<RouterOntStatus | null>;
  engine: Engine;
  ensureMicrophone(): Promise<boolean>;
}

export async function fetchCredentials(
  backend: Backend,
  address: string,
  identity: ProvisioningIdentity,
): Promise<ProvisioningReply> {
  const response = await backend.request({ address, method: "GET", path: buildProvisioningPath(identity) });
  const reply = parseProvisioningReply(response);
  if (reply.kind !== "config") logReplyShape("refresh", response, reply);
  return reply;
}

export async function enrolDevice(
  backend: Backend,
  address: string,
  identity: ProvisioningIdentity,
): Promise<ProvisioningReply> {
  const response = await backend.request({ address, method: "GET", path: buildProvisioningPath(identity, "add") });
  const reply = parseProvisioningReply(response);
  logReplyShape("enrol", response, reply);
  return reply;
}

export async function dewhitelistDevice(
  backend: Backend,
  address: string,
  identity: ProvisioningIdentity,
): Promise<{ ok: boolean; status: number }> {
  const response = await backend.request({
    address,
    method: "GET",
    path: buildProvisioningPath(identity, "remove"),
  });
  log.info(
    "onboarding",
    `dewhitelist reply: HTTP ${response.status}; body ${response.body.length} chars`,
  );
  return { ok: response.status === 200, status: response.status };
}

function logReplyShape(label: string, response: RouterResponse, reply: ProvisioningReply): void {
  log.info(
    "onboarding",
    `${label} reply: HTTP ${response.status} → ${reply.kind}${reply.kind === "rejected" ? ` (${reply.reason})` : ""}; headers ${Object.keys(response.headers).join(",") || "none"}; body ${response.body.length} chars`,
  );
}

export async function submitOtp(
  backend: Backend,
  address: string,
  cookie: string,
  code: string,
): Promise<ProvisioningReply> {
  const response = await backend.request({ address, method: "GET", path: buildOtpPath(code), cookie });
  const reply = parseProvisioningReply(response);
  if (reply.kind !== "config") logReplyShape("code", response, reply);
  return reply;
}
