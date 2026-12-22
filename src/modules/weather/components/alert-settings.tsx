"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { BellSlash, Plus, X } from "@/components/icons"
import { fieldClass, Toggle } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { MAX_WINDOWS, QUIET_FROM, QUIET_UNTIL, type AlertSettings, type AlertSettingsInput, type TimeWindow } from "../lib/alert-settings"
import { unmuteAlerts, updateAlertSettings } from "../server-actions"

type Group = "weekdays" | "weekend"
const GROUPS: { id: Group; label: string }[] = [
  { id: "weekdays", label: "Weekdays" },
  { id: "weekend", label: "Weekend" },
]

const inputOf = (s: AlertSettings): AlertSettingsInput => ({
  enabled: s.enabled,
  air: s.air,
  weekdays: s.weekdays,
  weekend: s.weekend,
  beforeEvents: s.beforeEvents,
})

/** A new window after the group's last one: an hour from where it ends (or 08:00), kept inside the day. */
function nextWindow(ws: TimeWindow[]): TimeWindow {
  const last = ws.at(-1)
  if (!last) return { from: "08:00", to: "09:00" }
  const h = Math.min(Number(last.to.slice(0, 2)) + 1, 21)
  return { from: `${String(h).padStart(2, "0")}:00`, to: `${String(h + 1).padStart(2, "0")}:00` }
}

/**
 * The Weather page's "Telegram alerts" card: osbot's rain and air alerts,
 * when they may come (windows per weekday group, before events with a place)
 * and a muted day from Telegram's 🔕 Mute today.
 */
export function AlertSettingsCard({ settings, place, mutedToday }: { settings: AlertSettings; place: string; mutedToday: boolean }) {
  const [draft, setDraft] = useState<AlertSettingsInput>(inputOf(settings))
  const [saved, setSaved] = useState<AlertSettingsInput>(inputOf(settings))
  const [muted, setMuted] = useState(mutedToday)
  const [pending, start] = useTransition()

  function save(next: AlertSettingsInput, done: string) {
    setDraft(next)
    start(async () => {
      const result = await safeAction(() => updateAlertSettings(next))
      if (!result.ok) {
        setDraft(saved)
        toast.error(result.error)
        return
      }
      const value = inputOf(result.value)
      setSaved(value)
      setDraft(value)
      toast.success(done)
    })
  }

  function unmute() {
    start(async () => {
      const result = await safeAction(() => unmuteAlerts())
      if (!result.ok) return void toast.error(result.error)
      setMuted(false)
      toast.success("Alerts back on for today")
    })
  }

  const badWindow = (w: TimeWindow) => !(w.from < w.to)
  const anyOn = draft.enabled || draft.air

  function setWindow(group: Group, index: number, window: TimeWindow) {
    setDraft((d) => ({ ...d, [group]: d[group].map((w, i) => (i === index ? window : w)) }))
  }

  /** Saves a group once its times are edited and every window in it makes sense. */
  function commit(group: Group) {
    const ws = draft[group]
    if (ws.some(badWindow) || JSON.stringify(ws) === JSON.stringify(saved[group])) return
    save(draft, "Alert windows saved")
  }

  return (
    <div className="grid gap-4">
      {muted && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/60 px-3 py-2 text-small">
          <BellSlash className="size-4 text-muted-foreground" />
          <span>Muted for today from Telegram.</span>
          <Button type="button" variant="link" className="h-auto p-0 text-[13px]" onClick={unmute} disabled={pending}>
            Unmute
          </Button>
        </p>
      )}
      <Toggle
        checked={draft.enabled}
        onChange={(on) => save({ ...draft, enabled: on }, on ? "Rain alerts on" : "Rain alerts off")}
        label="Rain, snow and storms"
        description={`osbot tells you about half an hour before it starts in ${place}: until when and how heavy. Once per shower; not for drizzle.`}
      />
      <Toggle
        checked={draft.air}
        onChange={(on) => save({ ...draft, air: on }, on ? "Air alerts on" : "Air alerts off")}
        label="Bad air"
        description="Once a day, when the air quality turns poor (European AQI 60 or more) within two hours."
      />

      <div className={cn("grid gap-3", !anyOn && "opacity-60")}>
        <div className="grid gap-0.5">
          <h3 className="text-body-strong">When</h3>
          <p className="text-caption text-muted-foreground">
            Only inside these windows, and never {QUIET_FROM}–{QUIET_UNTIL}.
          </p>
        </div>
        {GROUPS.map(({ id, label }) => (
          <fieldset key={id} disabled={!anyOn} className="grid gap-2">
            <legend className="text-small mb-1.5 text-muted-foreground">{label}</legend>
            {draft[id].length === 0 && <p className="text-small text-muted-foreground">No alerts</p>}
            {draft[id].map((w, i) => {
              const bad = badWindow(w)
              return (
                <div key={i} className="grid gap-1">
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={w.from}
                      onChange={(e) => e.target.value && setWindow(id, i, { ...w, from: e.target.value })}
                      onBlur={() => commit(id)}
                      aria-label={`${label} window ${i + 1} from`}
                      aria-invalid={bad || undefined}
                      className={cn(fieldClass, "w-28 tabular-nums md:w-28 dark:[color-scheme:dark]")}
                    />
                    <span className="text-muted-foreground" aria-hidden>
                      –
                    </span>
                    <input
                      type="time"
                      value={w.to}
                      onChange={(e) => e.target.value && setWindow(id, i, { ...w, to: e.target.value })}
                      onBlur={() => commit(id)}
                      aria-label={`${label} window ${i + 1} until`}
                      aria-invalid={bad || undefined}
                      className={cn(fieldClass, "w-28 tabular-nums md:w-28 dark:[color-scheme:dark]")}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11 md:size-8"
                      aria-label={`Remove ${label.toLowerCase()} window ${w.from}–${w.to}`}
                      onClick={() => save({ ...draft, [id]: draft[id].filter((_, j) => j !== i) }, "Window removed")}
                    >
                      <X />
                    </Button>
                  </div>
                  {bad && (
                    <p className="text-caption text-destructive" role="alert">
                      Ends before it starts; not saved yet.
                    </p>
                  )}
                </div>
              )
            })}
            {draft[id].length < MAX_WINDOWS && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-11 justify-self-start md:h-8"
                onClick={() => save({ ...draft, [id]: [...draft[id], nextWindow(draft[id])] }, "Window added")}
              >
                <Plus /> Add a window
              </Button>
            )}
          </fieldset>
        ))}
        <Toggle
          checked={draft.beforeEvents}
          disabled={!anyOn}
          onChange={(on) => save({ ...draft, beforeEvents: on }, on ? "Also before events" : "Windows only")}
          label="Before events with a place"
          description="Also in the hour before a calendar event that has a location, whatever the windows; the alert says which event."
        />
      </div>
      <p className="text-caption text-muted-foreground">
        Each alert has 🔕 Mute today. Forecast every 15 minutes from Open-Meteo; osbot checks every 10.
      </p>
    </div>
  )
}
