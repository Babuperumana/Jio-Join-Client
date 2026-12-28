import { useEffect, useState, useSyncExternalStore } from "react";
import type { AppState, HistoryEntry } from "@shared/types";
import { client } from "./transport";

function mirror<T>(load: () => Promise<T>, subscribe: (set: (value: T) => void) => () => void) {
  let value: T | null = null;
  const listeners = new Set<() => void>();
  const set = (next: T) => {
    value = next;
    for (const listener of listeners) listener();
  };
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    subscribe(set);
    void load()
      .then((loaded) => {
        if (value === null) set(loaded);
      })
      .catch(() => {
        // Server auth or startup wait will populate via SSE once unlocked.
      });
  };
  return {
    use(): T | null {
      return useSyncExternalStore(
        (listener) => {
          start();
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => value,
      );
    },
    reload() {
      void load().then(set).catch(() => {});
    },
  };
}

const appState = mirror<AppState>(
  () => client.getState(),
  (set) => client.on("state", set),
);

const history = mirror<HistoryEntry[]>(
  () => client.listHistory(),
  (set) => client.on("history", set),
);

export const useAppState = appState.use;
export const useHistory = history.use;
export const reloadAll = () => {
  appState.reload();
  history.reload();
};

export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
