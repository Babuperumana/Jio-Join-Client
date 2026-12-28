import { API_METHODS, type Api, type ApiEvents, type Bridge } from "@shared/types";

const TOKEN_STORAGE_KEY = "jiojoin_server_token";

let reconnectStreamFn: (() => void) | null = null;

export function getServerToken(): string {
  const fromQuery = new URLSearchParams(window.location.search).get("token");
  if (fromQuery) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, fromQuery);
    return fromQuery;
  }
  return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? "";
}

export function setServerToken(token: string): void {
  if (token) sessionStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
  else sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  reconnectStreamFn?.();
}

const EVENTS: readonly (keyof ApiEvents)[] = ["state", "history", "level", "navigate", "devicesChanged"];

const STATE_SYNC_METHODS = new Set<keyof Api>([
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
  "dismissCall",
  "updateSettings",
  "signOut",
]);

function createWebBridge(): Bridge {
  const listeners = new Map<keyof ApiEvents, Set<(payload: never) => void>>();
  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const dispatchEvent = <K extends keyof ApiEvents>(event: K, payload: ApiEvents[K]) => {
    const set = listeners.get(event);
    if (!set) return;
    for (const fn of set) (fn as (v: ApiEvents[K]) => void)(payload);
  };

  const closeStream = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (source) {
      source.close();
      source = null;
    }
  };

  const ensureStream = () => {
    if (source && source.readyState !== EventSource.CLOSED) return;
    closeStream();
    const token = getServerToken();
    const url = token ? `/api/events?token=${encodeURIComponent(token)}` : "/api/events";
    const es = new EventSource(url);
    source = es;

    for (const event of EVENTS) {
      es.addEventListener(event, (msg) => {
        let payload: unknown = undefined;
        try {
          payload = msg.data ? JSON.parse(msg.data) : undefined;
        } catch {
          payload = undefined;
        }
        dispatchEvent(event, payload as ApiEvents[typeof event]);
      });
    }
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) {
        if (source === es) source = null;
        if (!retryTimer && getServerToken()) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (listeners.size > 0) ensureStream();
          }, 2000);
        }
      }
    };
  };

  reconnectStreamFn = () => {
    closeStream();
    if (listeners.size > 0) ensureStream();
  };

  const callRpc = async (method: string, args: unknown[]) => {
    const token = getServerToken();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`/api/rpc/${method}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ args }),
    });
    const payload = (await response.json()) as { ok: boolean; result?: unknown; error?: string };
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error ?? `HTTP ${response.status}`);
    }
    return payload.result;
  };

  const api = Object.fromEntries(
    API_METHODS.map((method) => [
      method,
      async (...args: unknown[]) => {
        const result = await callRpc(method, args);
        if (STATE_SYNC_METHODS.has(method)) {
          void callRpc("getState", [])
            .then((fresh) => dispatchEvent("state", fresh as ApiEvents["state"]))
            .catch(() => {});
        }
        return result;
      },
    ]),
  ) as unknown as Api;

  return {
    ...api,
    on(event, listener) {
      ensureStream();
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener as (payload: never) => void);
      return () => {
        set?.delete(listener as (payload: never) => void);
      };
    },
  };
}

export const client: Bridge = window.jiojoin ?? createWebBridge();
