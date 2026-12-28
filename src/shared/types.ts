export type RuntimeMode = "desktop" | "server";

export type RouterSource = "dns" | "gateway" | "mdns" | "fallback" | "manual";

/** Non-PII router service capability flags from `/request_account` (HTTPS 7443). */
export interface RouterCapabilities {
  callWaiting: boolean;
  callBlocking: boolean;
  voicemail: boolean;
  sms: boolean;
}

/** Non-PII upstream reachability flags from `/getSrvReachabilityDetails` (HTTPS 7443). */
export interface RouterReachability {
  pcscf: string;
  ccs: string;
}

/** Non-PII health snapshot from the router's local management endpoint (HTTPS 7443). */
export interface RouterOntStatus {
  model: string;
  firmware: string;
  juiceVersion: string;
  imsRegistered: boolean | null;
  ipv6Available: boolean | null;
  capabilities?: RouterCapabilities;
  reachability?: RouterReachability;
}

export interface RouterInfo {
  address: string;
  source: RouterSource;
  server: string;
  ont?: RouterOntStatus;
}

export type DiscoveryState =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "found"; router: RouterInfo }
  | { status: "not-found"; reason: string; tried: string[] };

export type OnboardingPhase =
  | "idle"
  | "checking"
  | "needs-otp"
  | "requesting-otp"
  | "otp-sent"
  | "verifying";

export interface OnboardingState {
  discovery: DiscoveryState;
  phase: OnboardingPhase;
  otpSentTo: string;
  error: string;
  notice?: string;
}

export type LineStatus =
  | "signed-out"
  | "offline"
  | "connecting"
  | "registered"
  | "retrying"
  | "needs-otp";

export type LinePhase = "finding-router" | "refreshing" | "registering";

export interface LineState {
  status: LineStatus;
  phase?: LinePhase;
  detail: string;
  retryAt?: number;
  attempt: number;
}

export type CallDirection = "incoming" | "outgoing";
export type CallState = "dialing" | "ringing" | "incoming" | "connecting" | "active" | "ended";

export interface CallInfo {
  id: string;
  direction: CallDirection;
  number: string;
  name: string;
  state: CallState;
  startedAt: number;
  answeredAt?: number;
  endedAt?: number;
  muted: boolean;
  held: boolean;
  remoteHeld: boolean;
  codec: string;
  endReason: string;
  failed: boolean;
  notice?: string;
}

export type HistoryKind = "incoming" | "outgoing" | "missed" | "failed";

export interface HistoryEntry {
  id: string;
  kind: HistoryKind;
  number: string;
  name: string;
  at: number;
  durationSec: number;
  reason: string;
  seen: boolean;
}

export type ThemeSetting = "system" | "light" | "dark";

export interface Settings {
  launchAtLogin: boolean;
  startHidden: boolean;
  /** Router host or IP typed by the user; "" means find it automatically. */
  routerOverride: string;
  /** ALSA/Pulse/PipeWire device names; "" means the system default. */
  inputDevice: string;
  outputDevice: string;
  theme: ThemeSetting;
}

export const DEFAULT_SETTINGS: Settings = {
  launchAtLogin: false,
  startHidden: false,
  routerOverride: "",
  inputDevice: "",
  outputDevice: "",
  theme: "system",
};

export interface Account {
  deviceName: string;
  number: string;
}

export interface EngineStatus {
  ready: boolean;
  version: string;
  codecs: string[];
  error: string;
}

export type SignInStorage = "keychain" | "file" | "unsaved";

export interface AppState {
  platform: "linux";
  mode: RuntimeMode;
  version: string;
  demo: boolean;
  defaultDeviceName: string;
  account: Account | null;
  onboarding: OnboardingState;
  line: LineState;
  router: RouterInfo | null;
  call: CallInfo | null;
  secondaryCall: CallInfo | null;
  missedCount: number;
  settings: Settings;
  engine: EngineStatus;
  storage: SignInStorage;
  /** URL of the built-in Web UI when running in server mode (or desktop web bridge). */
  serverUrl?: string;
}

export type CheckOutcome = "done" | "authorise" | "retry";

export interface AudioDevice {
  name: string;
  input: boolean;
  output: boolean;
  transport?: string;
  sampleRate?: number;
}

export interface AudioDevices {
  devices: AudioDevice[];
  input: string;
  output: string;
}

export interface AudioLevel {
  mic: number;
  speaker: number;
}

export type MainView = "keypad" | "recents" | "settings";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export interface Api {
  getState(): Promise<AppState>;

  discover(): Promise<void>;
  checkDevice(deviceName: string): Promise<CheckOutcome>;
  requestOtp(): Promise<void>;
  submitOtp(code: string): Promise<void>;
  cancelOnboarding(): Promise<void>;

  reconnect(): Promise<void>;
  disconnect(): Promise<void>;

  dial(number: string): Promise<ActionResult>;
  answer(): Promise<ActionResult>;
  answerSecondary(): Promise<ActionResult>;
  declineSecondary(): Promise<void>;
  swapCalls(): Promise<ActionResult>;
  hangup(): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  setHold(held: boolean): Promise<void>;
  sendDtmf(digits: string): Promise<void>;
  dismissCall(): Promise<void>;

  getCallWaiting(): Promise<ActionResult & { enabled?: boolean }>;
  setCallWaiting(enabled: boolean): Promise<ActionResult & { enabled?: boolean }>;
  listBlockedContacts(): Promise<ActionResult & { contacts?: string[] }>;
  blockContact(number: string): Promise<ActionResult>;
  unblockContact(number: string): Promise<ActionResult>;

  listHistory(): Promise<HistoryEntry[]>;
  deleteHistory(id: string): Promise<void>;
  clearHistory(): Promise<void>;
  markMissedSeen(): Promise<void>;

  listAudioDevices(): Promise<AudioDevices>;
  setAudioDevices(devices: { input?: string; output?: string }): Promise<ActionResult>;
  setMeter(on: boolean): Promise<ActionResult>;
  playTestTone(): Promise<ActionResult>;

  updateSettings(patch: Partial<Settings>): Promise<void>;
  signOut(options?: { releaseSlot?: boolean }): Promise<ActionResult>;
  exportDiagnostics(): Promise<ActionResult & { path?: string; content?: string }>;
  showMainWindow(view?: MainView): Promise<void>;
}

export const API_METHODS = [
  "getState",
  "discover",
  "checkDevice",
  "requestOtp",
  "submitOtp",
  "cancelOnboarding",
  "reconnect",
  "disconnect",
  "dial",
  "answer",
  "answerSecondary",
  "declineSecondary",
  "swapCalls",
  "hangup",
  "setMuted",
  "setHold",
  "sendDtmf",
  "dismissCall",
  "getCallWaiting",
  "setCallWaiting",
  "listBlockedContacts",
  "blockContact",
  "unblockContact",
  "listHistory",
  "deleteHistory",
  "clearHistory",
  "markMissedSeen",
  "listAudioDevices",
  "setAudioDevices",
  "setMeter",
  "playTestTone",
  "updateSettings",
  "signOut",
  "exportDiagnostics",
  "showMainWindow",
] as const satisfies readonly (keyof Api)[];

export interface ApiEvents {
  state: AppState;
  history: HistoryEntry[];
  level: AudioLevel;
  navigate: MainView;
  devicesChanged: undefined;
}

export type Bridge = Api & {
  on<K extends keyof ApiEvents>(event: K, listener: (payload: ApiEvents[K]) => void): () => void;
};
