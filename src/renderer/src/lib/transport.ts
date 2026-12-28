import { API_METHODS, type Api, type ApiEvents, type Bridge } from "@shared/types";

const TOKEN_STORAGE_KEY = "jiojoin_server_token";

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
}

const EVENTS: readonly (keyof ApiEvents)[] = ["state", "history", "level", "navigate", "devicesChanged"];

function createWebBridge(): Bridge {
  const listeners = new Map<keyof ApiEvents, Set<(payload: never) => void>>();
  let source: EventSource | null = null;

  const ensureStream = () => {
    if (source) return;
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
        const set = listeners.get(event);
        if (set) {
          for (const fn of set) (fn as (v: unknown) => void)(payload);
        }
      });
    }
    es.onerror = () => {
      // EventSource reconnects automatically on transient disconnects.
    };
  };

  const api = Object.fromEntries(
    API_METHODS.map((method) => [
      method,
      async (...args: unknown[]) => {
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
