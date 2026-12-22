"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { fieldClass, Toggle } from "@/components/editor-fields"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import type { BriefSettings as Settings } from "../brief"
import { updateBriefSettings } from "../server-actions"

/**
 * Settings → Telegram: osbot's morning brief, on/off and its time (the owner's
 * clock), and its AI "Plan for today" (`aiOn`: the server has ANTHROPIC_API_KEY).
 */
export function BriefSettings({ settings, timezone, aiOn }: { settings: Settings; timezone: string; aiOn: boolean }) {
  const [enabled, setEnabled] = useState(settings.briefEnabled)
  const [time, setTime] = useState(settings.briefTime)
  const [plan, setPlan] = useState(settings.briefPlan)
  const [saved, setSaved] = useState(settings)
  const [, start] = useTransition()

  function save(next: Settings, done: string) {
    start(async () => {
      const result = await safeAction(() => updateBriefSettings(next))
      if (!result.ok) {
        setEnabled(saved.briefEnabled)
        setTime(saved.briefTime)
        setPlan(saved.briefPlan)
        toast.error(result.error)
        return
      }
      setSaved(result.value)
      toast.success(done)
    })
  }

  const briefToast = (on: boolean, at: string) => (on ? `Morning brief at ${at}` : "Morning brief off")

  return (
    <div className="grid gap-3">
      <h3 className="text-body-strong">Scheduled messages</h3>
      <Toggle
        checked={enabled}
        onChange={(on) => {
          setEnabled(on)
          save({ briefEnabled: on, briefTime: time, briefPlan: plan }, briefToast(on, time))
        }}
        label="Morning brief"
        description="Today's calendar, tasks, habits, money and payments in one message. Skipped if osbot is more than 3 hours late."
      />
      <label className={cn("flex items-center gap-3 pl-12", !enabled && "opacity-60")}>
        <span className="text-small text-muted-foreground">At</span>
        <input
          type="time"
          value={time}
          disabled={!enabled}
          onChange={(e) => setTime(e.target.value)}
          onBlur={() => enabled && time && time !== saved.briefTime && save({ briefEnabled: true, briefTime: time, briefPlan: plan }, briefToast(true, time))}
          aria-label="Morning brief time"
          className={cn(fieldClass, "h-11 w-32 tabular-nums md:h-9 dark:[color-scheme:dark]")}
        />
        <span className="text-caption text-muted-foreground">{timezone.replace(/_/g, " ")}</span>
      </label>
      <Toggle
        checked={aiOn && plan}
        disabled={!aiOn}
        onChange={(on) => {
          setPlan(on)
          save({ briefEnabled: enabled, briefTime: time, briefPlan: on }, on ? "AI plan on" : "AI plan off")
        }}
        label="AI plan in the morning brief"
        description={
          aiOn
            ? "Claude adds 2–4 lines on how to approach the day, written once a day from the brief. Counts toward the AI budget."
            : "Needs the AI assistant: add ANTHROPIC_API_KEY on the server."
        }
      />
      <p className="text-caption text-muted-foreground">
        The evening question is set in{" "}
        <Link href="/app/journal" className="text-text-accent underline-offset-4 hover:underline">
          Journal
        </Link>
        , habit reminders and the evening nudge in{" "}
        <Link href="/app/habits" className="text-text-accent underline-offset-4 hover:underline">
          Habits
        </Link>
        , rain and air alerts in{" "}
        <Link href="/app/weather#alerts" className="text-text-accent underline-offset-4 hover:underline">
          Weather
        </Link>
        . /brief shows the brief any time.
      </p>
    </div>
  )
}
