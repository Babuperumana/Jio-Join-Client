import { type ReactNode, useEffect, useState } from "react";
import type { AppState, AudioLevel } from "@shared/types";
import { DeviceSelect, useAudioDevices } from "@/components/DevicePickers";
import { StatusDot } from "@/components/StatusDot";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { describeRouter, routerSourceLabel, summariseLine } from "@/lib/format";
import { client } from "@/lib/transport";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="text-muted-foreground mb-2 px-1 text-xs font-medium">{title}</h2>
      <div className="bg-card divide-border divide-y rounded-xl border">{children}</div>
    </section>
  );
}

function Row({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex min-h-12 items-center gap-4 px-4 py-2.5 ${className}`}>{children}</div>;
}

function RowText({ title, detail }: { title: string; detail?: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="text-sm">{title}</p>
      {detail && <p className="text-muted-foreground mt-0.5 text-[13px]">{detail}</p>}
    </div>
  );
}

function MicrophoneTest() {
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!testing) return;
    const off = client.on("level", (value: AudioLevel) => setLevel(value.mic));
    const limit = setTimeout(() => setTesting(false), 20_000);
    return () => {
      off();
      clearTimeout(limit);
      setLevel(0);
      void client.setMeter(false);
    };
  }, [testing]);

  const toggle = async () => {
    setError("");
    if (testing) {
      setTesting(false);
      return;
    }
    const result = await client.setMeter(true);
    if (result.ok) setTesting(true);
    else setError(result.error ?? "The microphone couldn't be opened.");
  };

  const percent = Math.min(100, Math.round((level / 140) * 100));

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div
        className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full"
        role="meter"
        aria-label="Microphone level"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={testing ? percent : 0}
      >
        <div className="bg-call h-full rounded-full transition-[width] duration-100" style={{ width: `${percent}%` }} />
      </div>
      <Button variant="outline" size="sm" onClick={() => void toggle()} aria-pressed={testing}>
        {testing ? "Stop" : "Test microphone"}
      </Button>
      {error && (
        <p role="alert" className="text-destructive basis-full text-[13px]">
          {error}
        </p>
      )}
    </div>
  );
}

export function SettingsView({ state }: { state: AppState }) {
  const { settings, line, router, account } = state;
  const { audio, reload, choose } = useAudioDevices();
  const [routerDraft, setRouterDraft] = useState(settings.routerOverride);
  const [exported, setExported] = useState("");
  const [toneError, setToneError] = useState("");
  const [releaseSlot, setReleaseSlot] = useState(false);
  const [callWaiting, setCallWaiting] = useState<boolean | null>(null);
  const [callWaitingBusy, setCallWaitingBusy] = useState(false);
  const [callWaitingError, setCallWaitingError] = useState("");
  const [blocked, setBlocked] = useState<string[]>([]);
  const [blockDraft, setBlockDraft] = useState("");
  const [blockBusy, setBlockBusy] = useState(false);
  const [blockError, setBlockError] = useState("");
  const summary = summariseLine(line);
  const supportsCallWaiting = router?.ont?.capabilities?.callWaiting === true;
  const supportsCallBlocking = router?.ont?.capabilities?.callBlocking === true;

  useEffect(() => {
    if (!supportsCallBlocking || line.status !== "registered") return;
    let cancelled = false;
    void client.listBlockedContacts().then((res) => {
      if (cancelled) return;
      if (res.ok && res.contacts) {
        setBlocked(res.contacts);
        setBlockError("");
      } else if (res.error) {
        setBlockError(res.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [supportsCallBlocking, line.status, router?.address]);

  const refreshBlocked = async () => {
    const res = await client.listBlockedContacts();
    if (res.ok && res.contacts) {
      setBlocked(res.contacts);
      setBlockError("");
    } else if (res.error) {
      setBlockError(res.error);
    }
  };

  const addBlocked = async () => {
    const num = blockDraft.trim();
    if (!num) return;
    setBlockBusy(true);
    setBlockError("");
    const res = await client.blockContact(num);
    if (res.ok) {
      setBlockDraft("");
      await refreshBlocked();
    } else {
      setBlockError(res.error ?? "Couldn't block that number.");
    }
    setBlockBusy(false);
  };

  const removeBlocked = async (num: string) => {
    setBlockBusy(true);
    setBlockError("");
    const res = await client.unblockContact(num);
    if (res.ok) {
      await refreshBlocked();
    } else {
      setBlockError(res.error ?? "Couldn't unblock that number.");
    }
    setBlockBusy(false);
  };

  useEffect(() => {
    if (!supportsCallWaiting || line.status !== "registered") return;
    let cancelled = false;
    void client.getCallWaiting().then((res) => {
      if (cancelled) return;
      if (res.ok && typeof res.enabled === "boolean") {
        setCallWaiting(res.enabled);
        setCallWaitingError("");
      } else if (res.error) {
        setCallWaitingError(res.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [supportsCallWaiting, line.status, router?.address]);

  const toggleCallWaiting = async (next: boolean) => {
    setCallWaitingBusy(true);
    setCallWaitingError("");
    const res = await client.setCallWaiting(next);
    setCallWaitingBusy(false);
    if (res.ok && typeof res.enabled === "boolean") setCallWaiting(res.enabled);
    else setCallWaitingError(res.error ?? "Couldn't update call waiting.");
  };

  const saveRouter = () => {
    if (routerDraft.trim() !== settings.routerOverride) {
      void client.updateSettings({ routerOverride: routerDraft.trim() });
    }
  };

  const exportDiagnostics = async () => {
    const result = await client.exportDiagnostics();
    if (result.ok && result.content) {
      const blob = new Blob([result.content], { type: "text/plain;charset=utf-8" });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `jio-join-client-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`;
      a.click();
      URL.revokeObjectURL(href);
      setExported("Downloaded.");
    } else if (result.ok) {
      setExported("Saved.");
    } else if (result.error) {
      setExported(result.error);
    }
  };

  const routerDetail = router ? describeRouter(router) : null;

  return (
    <div className="h-full overflow-y-auto">
      <header className="titlebar bg-background sticky top-0 z-10">
        <div className="mx-auto flex h-[52px] max-w-xl items-center px-7">
          <h1 className="text-[15px] font-semibold">Settings</h1>
        </div>
      </header>
      <div className="mx-auto max-w-xl px-6 pb-10">
        <Section title="Line">
          <Row>
            <RowText title="Your number" />
            <span className="selectable text-muted-foreground tabular-nums">{account?.number}</span>
          </Row>
          <Row>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm">
                <StatusDot tone={summary.tone} />
                {summary.label}
              </p>
              {line.detail && <p className="text-muted-foreground mt-0.5 text-[13px]">{line.detail}</p>}
            </div>
            {line.status === "registered" || line.status === "connecting" ? (
              <Button variant="outline" size="sm" onClick={() => void client.disconnect()}>
                Disconnect
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => void client.reconnect()}>
                {line.status === "retrying" ? "Retry now" : "Connect"}
              </Button>
            )}
          </Row>
          <Row>
            <RowText title="Router" />
            <span className="text-muted-foreground text-right text-[13px] tabular-nums">
              {router ? (
                <>
                  {router.address}
                  {(router.ont?.model || routerDetail?.model) && ` · ${router.ont?.model || routerDetail?.model}`}
                  <br />
                  via {routerSourceLabel(router.source)}
                  {router.ont?.imsRegistered === false && (
                    <>
                      <br />
                      <span className="text-warning">Router voice service offline</span>
                    </>
                  )}
                </>
              ) : (
                "Not found yet"
              )}
            </span>
          </Row>
          {supportsCallWaiting && (
            <Row>
              <RowText
                title="Call waiting"
                detail={callWaitingError || "Let a second call ring while you're already on a call."}
              />
              <Switch
                aria-label="Call waiting"
                checked={callWaiting === true}
                disabled={callWaitingBusy || line.status !== "registered"}
                onCheckedChange={(on) => void toggleCallWaiting(on)}
              />
            </Row>
          )}
          {supportsCallBlocking && (
            <div className="grid gap-2.5 px-4 py-3">
              <RowText
                title="Blocked numbers"
                detail={blockError || "Blocked on your JioFiber router across all devices."}
              />
              <div className="flex items-center gap-2">
                <Input
                  value={blockDraft}
                  onChange={(e) => setBlockDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void addBlocked();
                  }}
                  placeholder="Number to block"
                  disabled={blockBusy || line.status !== "registered"}
                  className="h-8 text-sm tabular-nums"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={blockBusy || !blockDraft.trim() || line.status !== "registered"}
                  onClick={() => void addBlocked()}
                >
                  Block
                </Button>
              </div>
              {blocked.length > 0 && (
                <ul className="divide-border divide-y rounded-lg border">
                  {blocked.map((num) => (
                    <li key={num} className="flex items-center justify-between px-3 py-1.5 text-sm">
                      <span className="selectable tabular-nums">{num}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={blockBusy}
                        onClick={() => void removeBlocked(num)}
                      >
                        Unblock
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Section>

        <Section title="Audio">
          <div className="grid gap-3 px-4 py-3.5">
            <DeviceSelect id="input" label="Microphone" kind="input" audio={audio} onChoose={choose} onOpen={reload} />
            <MicrophoneTest />
          </div>
          <div className="grid gap-3 px-4 py-3.5">
            <DeviceSelect id="output" label="Speaker" kind="output" audio={audio} onChoose={choose} onOpen={reload} />
            <div className="flex items-center gap-3">
              <p className="text-muted-foreground flex-1 text-[13px]">
                {toneError || "Calls and the ringtone play through this device."}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const result = await client.playTestTone();
                  setToneError(result.ok ? "" : (result.error ?? "The speaker couldn't be opened."));
                }}
              >
                Play test tone
              </Button>
            </div>
          </div>
        </Section>

        <Section title="General">
          {state.mode === "desktop" ? (
            <>
              <Row>
                <RowText
                  title="Open at login"
                  detail="Incoming calls only ring while Jio-Join Client is running."
                />
                <Switch
                  aria-label="Open at login"
                  checked={settings.launchAtLogin}
                  onCheckedChange={(launchAtLogin) => void client.updateSettings({ launchAtLogin })}
                />
              </Row>
              <Row>
                <RowText title="Start in the system tray" detail="Open without showing the window." />
                <Switch
                  aria-label="Start in the system tray"
                  checked={settings.startHidden}
                  onCheckedChange={(startHidden) => void client.updateSettings({ startHidden })}
                />
              </Row>
            </>
          ) : (
            <Row>
              <RowText
                title="Linux Server Daemon"
                detail="Managed via jiojoin-daemon / systemd. Calls ring as long as the daemon is active."
              />
              {state.serverUrl && (
                <span className="selectable text-muted-foreground text-xs">{state.serverUrl}</span>
              )}
            </Row>
          )}
          <Row>
            <RowText title="Appearance" />
            <Select
              value={settings.theme}
              onValueChange={(theme) => void client.updateSettings({ theme: theme as typeof settings.theme })}
            >
              <SelectTrigger size="sm" className="w-32" aria-label="Appearance">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="system">System</SelectItem>
                <SelectItem value="light">Light</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
              </SelectContent>
            </Select>
          </Row>
        </Section>

        <Section title="Router">
          <div className="grid gap-1.5 px-4 py-3.5">
            <Label htmlFor="router">Router address</Label>
            <div className="flex gap-2">
              <Input
                id="router"
                value={routerDraft}
                placeholder="Automatic"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setRouterDraft(event.target.value)}
                onBlur={saveRouter}
                onKeyDown={(event) => event.key === "Enter" && saveRouter()}
              />
              {routerDraft !== "" && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setRouterDraft("");
                    void client.updateSettings({ routerOverride: "" });
                  }}
                >
                  Use automatic
                </Button>
              )}
            </div>
            <p className="text-muted-foreground text-[13px]">
              Leave empty to find the router by its name, jiofiber.local.html, or your default gateway. Enter
              an address only if that fails on your network.
            </p>
          </div>
        </Section>

        <Section title="Help">
          <Row>
            <RowText
              title="Diagnostics"
              detail={exported || "A report with numbers, names and device identifiers removed."}
            />
            <Button variant="outline" size="sm" onClick={() => void exportDiagnostics()}>
              Export…
            </Button>
          </Row>
        </Section>

        <Section title="This device">
          <Row>
            <RowText
              title={account?.deviceName ?? ""}
              detail={
                state.storage === "keychain"
                  ? "Authorised on your router. The sign-in is kept in your system keyring."
                  : state.storage === "file"
                    ? "Authorised on your router. The sign-in is kept in a 0600 file readable only by your Linux user."
                    : "Authorised on your router, but the sign-in couldn't be saved. You'll need to set up again after restarting."
              }
            />
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm">
                  Sign out…
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Sign out of this line?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This removes your line's details and call history from this machine. By default it keeps this
                    device ID on the router so signing back in needs no code.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <label className="flex items-start gap-2.5 py-1 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-current"
                    checked={releaseSlot}
                    onChange={(event) => setReleaseSlot(event.target.checked)}
                  />
                  <span className="text-muted-foreground text-[13px] leading-snug">
                    Also remove this machine from the router's device list (frees one of the line's device slots)
                  </span>
                </label>
                <AlertDialogFooter>
                  <AlertDialogCancel onClick={() => setReleaseSlot(false)}>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    onClick={() => void client.signOut({ releaseSlot })}
                  >
                    Sign out
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </Row>
        </Section>

        <p className="text-muted-foreground px-1 text-xs">
          Jio-Join Client {state.version} ({state.mode})
          {state.engine.ready && ` · calling engine ${state.engine.version}`}
          {state.demo && " · demo mode, no real calls"}
        </p>
      </div>
    </div>
  );
}
