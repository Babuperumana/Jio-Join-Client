import { useCallback, useEffect, useState } from "react";
import type { AudioDevices } from "@shared/types";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { client } from "@/lib/transport";

const SYSTEM_DEFAULT = "__default__";

export function useAudioDevices() {
  const [audio, setAudio] = useState<AudioDevices | null>(null);
  const reload = useCallback(() => {
    void client.listAudioDevices().then(setAudio).catch(() => {});
  }, []);
  useEffect(() => {
    reload();
    return client.on("devicesChanged", reload);
  }, [reload]);

  const choose = (kind: "input" | "output", value: string) => {
    const name = value === SYSTEM_DEFAULT ? "" : value;
    setAudio((current) => (current ? { ...current, [kind]: name } : current));
    void client.setAudioDevices({ [kind]: name });
  };
  return { audio, reload, choose };
}

export function DeviceSelect({
  id,
  label,
  kind,
  audio,
  onChoose,
  onOpen,
}: {
  id: string;
  label: string;
  kind: "input" | "output";
  audio: AudioDevices | null;
  onChoose(kind: "input" | "output", value: string): void;
  onOpen?(): void;
}) {
  const options = (audio?.devices ?? []).filter((device) => device[kind]);
  const selected = audio?.[kind] ?? "";
  const missing = selected !== "" && !options.some((device) => device.name === selected);

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={selected === "" ? SYSTEM_DEFAULT : selected}
        onValueChange={(value) => onChoose(kind, value)}
        onOpenChange={(open) => open && onOpen?.()}
        disabled={audio === null}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Loading…" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SYSTEM_DEFAULT}>System default</SelectItem>
          {options.map((device) => (
            <SelectItem key={device.name} value={device.name}>
              {device.name}
              {device.transport === "bluetooth" ? " · Bluetooth" : device.transport === "usb" ? " · USB" : ""}
            </SelectItem>
          ))}
          {missing && <SelectItem value={selected}>{selected} (not connected)</SelectItem>}
        </SelectContent>
      </Select>
    </div>
  );
}
