import { createDecipheriv, createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";

export const ROUTER_HOSTNAME = "jiofiber.local.html";
export const PROVISIONING_PORT = 8443;
export const MANAGEMENT_PORT = 7443;
export const DEFAULT_SIP_PORT = 5068;

export interface ProvisioningIdentity {
  deviceId: string;
  deviceName: string;
}

export interface ProvisionedLine {
  realm: string;
  homeDomain: string;
  authUser: string;
  password: string;
  publicIdentity: string;
  instanceId: string;
  psoltid: string;
  sipPort: number;
}

export type ProvisioningReply =
  | { kind: "config"; line: ProvisionedLine }
  | { kind: "otp-required"; cookie: string; sentTo: string }
  | { kind: "not-authorised" }
  | { kind: "rejected"; status: number; reason: string };

export function sanitizeDeviceName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 32);
  return cleaned === "" ? "Linux" : cleaned;
}

export type ProvisioningOpType = "add" | "remove";

export function buildProvisioningPath(identity: ProvisioningIdentity, opType?: ProvisioningOpType): string {
  const name = sanitizeDeviceName(identity.deviceName);
  const query = new URLSearchParams({
    terminal_sw_version: "RCSAndrd",
    terminal_vendor: name,
    terminal_model: name,
    SMS_port: "0",
    act_type: "volatile",
    IMSI: "",
    msisdn: "",
    IMEI: "",
    vers: "0",
    token: "",
    rcs_state: "0",
    rcs_version: "5.1B",
    rcs_profile: "joyn_blackbird",
    client_vendor: "JUIC",
    default_sms_app: "2",
    default_vvm_app: "0",
    device_type: "vvm",
    client_version: "JSEAndrd-1.0",
    mac_address: identity.deviceId,
    alias: name,
    nwk_intf: "wifi",
  });
  if (opType) query.set("op_type", opType);
  return `/?${query.toString()}`;
}

export function isValidOtp(code: string): boolean {
  return /^\d{4,8}$/.test(code);
}

export function buildOtpPath(code: string): string {
  if (!isValidOtp(code)) throw new Error("OTP must be 4 to 8 digits");
  return `/?OTP=${code}`;
}

export function cookieFromSetCookie(header: string | string[] | undefined): string {
  if (!header) return "";
  const list = Array.isArray(header) ? header : [header];
  return list
    .map((entry) => entry.split(";")[0]?.trim() ?? "")
    .filter((pair) => pair.includes("="))
    .join("; ");
}

interface RawReply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

const JUICE_CONFIG_PASSPHRASE = "#L*13i!p&15*U~%0";

function headerFlagTrue(value: string | string[] | undefined): boolean {
  if (typeof value === "string") return value.trim().toLowerCase() === "true";
  if (Array.isArray(value)) return value.some((entry) => entry.trim().toLowerCase() === "true");
  return false;
}

/** Decrypts a JUICE 3.0 (`X-Content-Encrypted: true`) provisioning body: Base64(16-byte IV || AES-256-CBC(XML)). */
export function decryptProvisioningBody(encoded: string): string | null {
  const cleaned = encoded.replace(/\s+/g, "");
  if (cleaned === "" || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return null;
  }
  const raw = Buffer.from(cleaned, "base64");
  if (raw.length <= 16 || (raw.length - 16) % 16 !== 0) return null;

  const key = createHash("sha256").update(JUICE_CONFIG_PASSPHRASE, "utf8").digest();
  const iv = raw.subarray(0, 16);
  const ciphertext = raw.subarray(16);
  try {
    const decipher = createDecipheriv("aes-256-cbc", key, iv);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function parseProvisioningReply(reply: RawReply): ProvisioningReply {
  if (reply.status === 407) return { kind: "not-authorised" };
  let body = reply.body.trim();
  if (reply.status === 200 && headerFlagTrue(reply.headers["x-content-encrypted"])) {
    const decrypted = decryptProvisioningBody(body);
    if (decrypted === null) {
      return { kind: "rejected", status: reply.status, reason: "undecryptable reply" };
    }
    body = decrypted.trim();
  }
  if (reply.status === 200 && body.includes("<wap-provisioningdoc")) {
    const parsed = parseProvisioningXml(body);
    if (parsed.ok) return { kind: "config", line: parsed.line };
    if (parsed.reason === "unreadable reply" || !parsed.noAccount) {
      return { kind: "rejected", status: reply.status, reason: parsed.reason };
    }
    return { kind: "not-authorised" };
  }
  const cookie = cookieFromSetCookie(reply.headers["set-cookie"]);
  if (reply.status === 200 && body === "" && cookie !== "") {
    const sentTo = reply.headers["x-amn"];
    return {
      kind: "otp-required",
      cookie,
      sentTo: typeof sentTo === "string" ? sentTo.trim() : "",
    };
  }
  return {
    kind: "rejected",
    status: reply.status,
    reason: reply.status === 200 ? (body === "" ? "empty reply" : "unexpected reply") : `HTTP ${reply.status}`,
  };
}

interface Parm {
  name: string;
  value: string;
  path: string[];
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  isArray: (name) => name === "characteristic" || name === "parm",
  parseAttributeValue: false,
  processEntities: true,
});

function collectParms(node: unknown, path: string[], out: Parm[]): void {
  if (typeof node !== "object" || node === null) return;
  const record = node as Record<string, unknown>;
  for (const parm of (record.parm as unknown[] | undefined) ?? []) {
    if (typeof parm !== "object" || parm === null) continue;
    const { name, value } = parm as Record<string, unknown>;
    if (typeof name === "string") out.push({ name, value: String(value ?? ""), path });
  }
  for (const child of (record.characteristic as unknown[] | undefined) ?? []) {
    if (typeof child !== "object" || child === null) continue;
    const type = (child as Record<string, unknown>).type;
    collectParms(child, [...path, typeof type === "string" ? type : ""], out);
  }
}

export function parseProvisioningXml(
  text: string,
): { ok: true; line: ProvisionedLine } | { ok: false; reason: string; noAccount?: boolean } {
  let doc: unknown;
  try {
    doc = (xml.parse(text) as Record<string, unknown>)["wap-provisioningdoc"];
  } catch {
    return { ok: false, reason: "unreadable reply" };
  }
  if (!doc) return { ok: false, reason: "unreadable reply" };

  const parms: Parm[] = [];
  collectParms(doc, [], parms);
  const first = (name: string, under?: string): string =>
    parms
      .find((p) => p.name.toLowerCase() === name && (!under || p.path.includes(under)))
      ?.value.trim() ?? "";

  const realm = first("realm", "appauth") || first("realm");
  const homeDomain = first("home_network_domain_name") || realm;
  const password = first("userpwd", "appauth") || first("userpwd");
  const publicIdentity = first("public_user_identity");
  const privateIdentity = first("private_user_identity");
  const authUser =
    first("username", "appauth") || first("username") || privateIdentity.replace(/^sips?:/i, "");
  const instanceId = first("uuid_value");
  const psoltid = first("psoltid");
  const address = first("address", "lbo_p-cscf_address");

  const missing = Object.entries({ realm, password, publicIdentity, authUser, instanceId })
    .filter(([, value]) => value === "")
    .map(([key]) => key);
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `reply is missing ${missing.join(", ")}`,
      noAccount: password === "" && publicIdentity === "",
    };
  }
  if (!/^sips?:[^@\s]+@[^@\s]+$/i.test(publicIdentity)) {
    return { ok: false, reason: "reply has an unusable identity" };
  }
  if (!/^[0-9a-f-]{8,64}$/i.test(instanceId)) {
    return { ok: false, reason: "reply has an unusable instance id" };
  }

  return {
    ok: true,
    line: {
      realm,
      homeDomain,
      authUser,
      password,
      publicIdentity,
      instanceId,
      psoltid,
      sipPort: portFromAddress(address),
    },
  };
}

function portFromAddress(address: string): number {
  const match = /:(\d{2,5})$/.exec(address);
  const port = match ? Number(match[1]) : NaN;
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_SIP_PORT;
}

export function numberFromIdentity(publicIdentity: string): string {
  return /^sips?:([^@]+)@/i.exec(publicIdentity)?.[1] ?? "";
}

export function buildSipAccount(line: ProvisionedLine, routerAddress: string, localAddress: string) {
  const psap = line.psoltid.replace(/^\+/, "");
  return {
    proxy: `sip:${routerAddress}:${line.sipPort};transport=tls;lr`,
    registrar: `sip:${line.homeDomain}`,
    identity: line.publicIdentity,
    authUser: line.authUser,
    authRealm: line.realm,
    password: line.password,
    instanceId: line.instanceId,
    pani: psap ? `GPON;PSAPId=+${psap}` : "GPON",
    localAddress,
    tlsName: ROUTER_HOSTNAME,
    rtpPort: 52000,
    expires: 3600,
  };
}

export function buildDialUri(dial: string, homeDomain: string): string {
  return `sip:${dial.replace(/#/g, "%23")}@${homeDomain};phone-context=${homeDomain};user=phone`;
}
