import { randomBytes } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { log } from "../logger";
import { readJson, removeFile, writeFileAtomic } from "./files";

export interface VaultData {
  deviceId: string;
  deviceName: string;
  number: string;
  onboarded: boolean;
}

/** Optional OS keyring / Secret Service adapter (e.g. Electron safeStorage on Linux Desktop). */
export interface VaultCryptoAdapter {
  isAvailable(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  decrypt(cipher: Buffer): Promise<string>;
}

export function generateDeviceId(): string {
  const bytes = randomBytes(6);
  bytes[0] = ((bytes[0] ?? 0) & 0xfc) | 0x02;
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join(":");
}

function isVaultData(value: unknown): value is VaultData {
  const record = value as Partial<VaultData> | null;
  return typeof record?.deviceId === "string" && record.deviceId !== "";
}

/**
 * Keeps the device identity and line display number.
 * Uses the OS keyring when an adapter is available (Desktop), otherwise stores
 * in a `0600` file readable only by the current Linux user (Server / headless).
 */
export class Vault {
  private data: VaultData | null = null;
  unreadable = false;

  private constructor(
    private readonly encryptedPath: string,
    private readonly plainPath: string,
    readonly secure: boolean,
    private readonly crypto?: VaultCryptoAdapter,
  ) {}

  static inMemory(): Vault {
    return new Vault("", "", false);
  }

  static async open(
    encryptedPath: string,
    plainPath: string,
    crypto?: VaultCryptoAdapter,
  ): Promise<Vault> {
    const secure = crypto ? await crypto.isAvailable().catch(() => false) : false;
    const vault = new Vault(encryptedPath, plainPath, secure, crypto);
    if (vault.secure) vault.data = await vault.readEncrypted();
    if (!vault.data && !vault.unreadable) {
      const plain = readJson<unknown>(plainPath, null);
      if (isVaultData(plain)) {
        vault.data = plain;
        if (vault.secure) await vault.set(plain);
      }
    }
    return vault;
  }

  get(): VaultData | null {
    return this.data;
  }

  async set(data: VaultData): Promise<boolean> {
    this.data = data;
    if (!this.encryptedPath && !this.plainPath) return true;
    try {
      if (this.secure && this.crypto) {
        const encrypted = await this.crypto.encrypt(JSON.stringify(data));
        if (this.data !== data) return true;
        writeFileAtomic(this.encryptedPath, encrypted);
        removeFile(this.plainPath);
      } else {
        writeFileAtomic(this.plainPath, JSON.stringify(data));
      }
      this.unreadable = false;
      return true;
    } catch (error) {
      log.error("vault", `could not save the sign-in: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  async forgetLine(): Promise<void> {
    const current = this.data;
    if (!current) return;
    await this.set({ deviceId: current.deviceId, deviceName: current.deviceName, number: "", onboarded: false });
  }

  async adoptImport(path: string): Promise<boolean> {
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch {
      return false;
    }
    await rm(path, { force: true });
    if (this.data?.onboarded) return false;
    try {
      const parsed = JSON.parse(text) as Partial<VaultData>;
      const deviceId = String(parsed.deviceId ?? "").trim().toUpperCase();
      if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(deviceId)) return false;
      const deviceName = typeof parsed.deviceName === "string" ? parsed.deviceName.trim() : "";
      await this.set({ deviceId, deviceName: deviceName || "Linux", number: "", onboarded: false });
      return true;
    } catch {
      return false;
    }
  }

  private async readEncrypted(): Promise<VaultData | null> {
    if (!this.crypto) return null;
    let raw: Buffer;
    try {
      raw = await readFile(this.encryptedPath);
    } catch {
      return null;
    }
    try {
      const result = await this.crypto.decrypt(raw);
      const parsed: unknown = JSON.parse(result);
      if (isVaultData(parsed)) return parsed;
    } catch {
      // Keep the encrypted file in case keyring access is restored later.
    }
    this.unreadable = true;
    log.warn("vault", "the saved sign-in couldn't be read from the keyring; keeping the file");
    return null;
  }
}
