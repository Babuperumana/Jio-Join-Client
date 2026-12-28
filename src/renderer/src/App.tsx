import { CircleAlert, Clock, Grip, KeyRound, Settings } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { AppState, MainView } from "@shared/types";
import { AuthoriseStep } from "@/components/AuthoriseStep";
import { StatusDot } from "@/components/StatusDot";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { summariseLine } from "@/lib/format";
import { reloadAll, useAppState, useHistory } from "@/lib/store";
import { client, setServerToken } from "@/lib/transport";
import { cn } from "@/lib/utils";
import { CallView } from "@/views/CallView";
import { DialerView } from "@/views/DialerView";
import { Onboarding } from "@/views/Onboarding";
import { RecentsView } from "@/views/RecentsView";
import { SettingsView } from "@/views/SettingsView";

const NAV: readonly { view: MainView; label: string; icon: typeof Grip }[] = [
  { view: "keypad", label: "Keypad", icon: Grip },
  { view: "recents", label: "Recents", icon: Clock },
  { view: "settings", label: "Settings", icon: Settings },
];

function Banner({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <div
      role="status"
      className="bg-warning-surface border-warning-border text-warning mx-4 flex items-center gap-2.5 rounded-lg border py-2 pr-2 pl-3.5 text-[13px]"
    >
      <CircleAlert className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">{children}</p>
      {action}
    </div>
  );
}

function LineBanner({ state, onAuthorise }: { state: AppState; onAuthorise(): void }) {
  const { line } = state;
  if (line.status === "retrying") {
    return (
      <Banner
        action={
          <Button variant="outline" size="sm" onClick={() => void client.reconnect()}>
            Retry now
          </Button>
        }
      >
        {line.detail || "Not connected."} Trying again automatically.
      </Banner>
    );
  }
  if (line.status === "offline") {
    return (
      <Banner
        action={
          <Button variant="outline" size="sm" onClick={() => void client.reconnect()}>
            Connect
          </Button>
        }
      >
        You're disconnected, so calls won't ring here.
      </Banner>
    );
  }
  if (line.status === "needs-otp") {
    return (
      <Banner
        action={
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => void client.reconnect()}>
              Check again
            </Button>
            <Button variant="outline" size="sm" onClick={onAuthorise}>
              Authorise…
            </Button>
          </div>
        }
      >
        Your router doesn't recognise this device. It may have been removed, or replaced by a newer one.
      </Banner>
    );
  }
  return null;
}

function Shell({ state }: { state: AppState }) {
  const [view, setView] = useState<MainView>("keypad");
  const [number, setNumber] = useState("");
  const [authorising, setAuthorising] = useState(false);
  const history = useHistory();
  const summary = summariseLine(state.line);
  const needsOtp = state.line.status === "needs-otp";

  useEffect(() => client.on("navigate", setView), []);
  useEffect(() => {
    if (!needsOtp) setAuthorising(false);
  }, [needsOtp]);

  const banner = <LineBanner state={state} onAuthorise={() => setAuthorising(true)} />;

  return (
    <div className="flex h-full">
      <aside className="bg-sidebar border-sidebar-border flex w-[200px] shrink-0 flex-col border-r">
        <div className="drag flex h-[52px] shrink-0 items-end justify-between px-4 pb-1.5">
          <span className="text-[13px] font-semibold">Jio-Join Client</span>
          {state.mode === "server" && (
            <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[10px] font-medium">
              Server
            </span>
          )}
        </div>
        <nav className="flex flex-col gap-0.5 px-2.5" aria-label="Sections">
          {NAV.map(({ view: target, label, icon: Icon }) => (
            <button
              key={target}
              type="button"
              aria-current={view === target ? "page" : undefined}
              onClick={() => setView(target)}
              className={cn(
                "focus-visible:ring-ring/60 flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-sm outline-none focus-visible:ring-[3px]",
                view === target ? "bg-accent font-medium" : "hover:bg-accent/60",
              )}
            >
              <Icon className={cn("size-4", view === target ? "text-primary" : "text-muted-foreground")} aria-hidden />
              <span className="flex-1">{label}</span>
              {target === "recents" && state.missedCount > 0 && (
                <span
                  className="bg-destructive min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold text-white"
                  aria-label={`${state.missedCount} missed`}
                >
                  {state.missedCount}
                </span>
              )}
            </button>
          ))}
        </nav>
        <button
          type="button"
          onClick={() => setView("settings")}
          title="Line status"
          className="hover:bg-accent/60 focus-visible:ring-ring/60 mx-2.5 mt-auto mb-3 rounded-md px-2.5 py-2 text-left outline-none focus-visible:ring-[3px]"
        >
          <span className="flex items-center gap-2 text-[13px]">
            <StatusDot tone={summary.tone} />
            {summary.label}
          </span>
          <span className="text-muted-foreground mt-0.5 block truncate pl-4 text-xs tabular-nums">
            {state.account?.number}
          </span>
        </button>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {view === "keypad" && (
          <>
            <div className="titlebar h-[52px] shrink-0" />
            {banner}
          </>
        )}
        <div className="min-h-0 flex-1">
          {view === "keypad" && <DialerView state={state} number={number} onNumberChange={setNumber} />}
          {view === "recents" && (
            <RecentsView
              entries={history}
              banner={banner}
              canCall={state.line.status === "registered"}
              onCall={(target) => client.dial(target)}
            />
          )}
          {view === "settings" && <SettingsView state={state} />}
        </div>
      </main>

      <AlertDialog open={authorising && needsOtp} onOpenChange={setAuthorising}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm this device</AlertDialogTitle>
            <AlertDialogDescription>
              Your router no longer has this machine on its list of allowed devices.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AuthoriseStep onboarding={state.onboarding} />
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function TokenGate({ onUnlock }: { onUnlock(): void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setServerToken(token);
    try {
      await client.getState();
      reloadAll();
      onUnlock();
    } catch {
      setServerToken("");
      setError("Invalid server token.");
    }
  };

  return (
    <div className="flex h-full items-center justify-center px-6">
      <form onSubmit={submit} className="bg-card grid w-full max-w-sm gap-4 rounded-xl border p-6">
        <div className="flex items-center gap-2.5">
          <KeyRound className="text-primary size-5" />
          <h1 className="text-lg font-semibold">Jio-Join Client Server</h1>
        </div>
        <p className="text-muted-foreground text-sm">
          Enter the server token from your Linux server&apos;s <code className="text-xs">server-token</code> file.
        </p>
        <Input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Server access token"
          autoFocus
        />
        {error && <p className="text-destructive text-sm">{error}</p>}
        <Button type="submit" disabled={!token.trim()}>
          Connect
        </Button>
      </form>
    </div>
  );
}

export function App() {
  const state = useAppState();
  const [settingUp, setSettingUp] = useState<boolean | null>(null);
  const [needsToken, setNeedsToken] = useState(false);

  useEffect(() => {
    if (window.jiojoin || state) return;
    void fetch("/api/health")
      .then((res) => res.json())
      .then((info: { tokenRequired?: boolean }) => {
        if (info.tokenRequired) setNeedsToken(true);
      })
      .catch(() => {});
  }, [state]);

  useEffect(() => {
    if (!state) return;
    document.documentElement.dataset.platform = state.platform;
    document.documentElement.dataset.theme = state.settings.theme;
  }, [state?.platform, state?.settings.theme]);

  useEffect(() => {
    if (!state) return;
    if (settingUp === null) setSettingUp(state.account === null);
    else if (state.account === null && !settingUp) setSettingUp(true);
  }, [state?.account, settingUp]);

  if (!state) {
    if (needsToken) return <TokenGate onUnlock={() => setNeedsToken(false)} />;
    return <div className="drag h-full" />;
  }
  if (settingUp === null) return <div className="drag h-full" />;
  if (state.call) return <CallView call={state.call} secondaryCall={state.secondaryCall} />;
  if (settingUp) return <Onboarding state={state} onDone={() => setSettingUp(false)} />;
  return <Shell state={state} />;
}
