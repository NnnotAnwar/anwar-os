import Link from "next/link"
import { monthlyUsage, monthlyVoiceUsage } from "@/core/ai-usage"
import { requireViewer } from "@/core/auth"
import { modulesFor } from "@/core/module"
import { claudeConfig } from "@/lib/claude"
import { formatTokens, formatUsd } from "@/lib/claude-pricing"
import { voiceConfig } from "@/lib/elevenlabs"
import { modules } from "@/modules/_registry"

/** Settings → "AI assistant": on/off, the models, one line of this month's usage, and osbot's voice messages. */
export async function AssistantUsageSection() {
  const viewer = await requireViewer()
  if (!modulesFor(modules, viewer.role).some((m) => m.id === "assistant")) return null
  const config = claudeConfig()
  const voice = voiceConfig()
  const [usage, voiceUsage] = await Promise.all([monthlyUsage(viewer.timezone), monthlyVoiceUsage(viewer.timezone)])
  const voiceMinutes = Math.ceil(voiceUsage.seconds / 60)
  const tokens = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
  const month = new Intl.DateTimeFormat("en", { month: "long", timeZone: viewer.timezone }).format(new Date())

  return (
    <section aria-labelledby="assistant-heading" className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
      <div className="grid content-start gap-1">
        <h2 id="assistant-heading" className="font-medium">
          AI assistant
        </h2>
        <p className="text-sm text-muted-foreground">
          Claude answers in the Assistant, reads receipt photos in Budget and the expense bot, and writes the plan in osbot&apos;s morning brief. ElevenLabs turns voice messages to osbot into text.
        </p>
      </div>
      <div className="glass grid gap-2 rounded-xl p-5" data-testid="assistant-usage">
        {config.apiKey ? (
          <p className="text-body">
            On · chat <span className="text-muted-foreground">{config.chatModel}</span>, receipts <span className="text-muted-foreground">{config.receiptModel}</span>
          </p>
        ) : (
          <p className="text-body">
            Off · add <code>ANTHROPIC_API_KEY</code> on the server to switch it on.
          </p>
        )}
        <p className="text-meta text-muted-foreground tabular-nums">
          {month}: {usage.requests} {usage.requests === 1 ? "request" : "requests"} · {formatTokens(tokens)} tokens · ≈ {formatUsd(usage.costMicroUsd)}
          {config.monthlyLimitUsd !== null && ` of $${config.monthlyLimitUsd}`}
        </p>
        <p className="text-body mt-2" data-testid="voice-usage">
          {voice.apiKey ? (
            <>
              Voice in Telegram · on <span className="text-muted-foreground">ElevenLabs {voice.model}</span>
            </>
          ) : (
            <>
              Voice in Telegram · off: add <code>ELEVENLABS_API_KEY</code> on the server.
            </>
          )}
        </p>
        {(voice.apiKey || voiceUsage.messages > 0) && (
          <p className="text-meta text-muted-foreground tabular-nums">
            {month}: {voiceUsage.messages} {voiceUsage.messages === 1 ? "voice message" : "voice messages"} · {voiceMinutes} min
            {voice.monthlyLimitMinutes !== null && ` of ${voice.monthlyLimitMinutes}`} · ≈&nbsp;{formatUsd(voiceUsage.costMicroUsd)}
          </p>
        )}
        <p className="text-caption text-muted-foreground">
          Estimated from list prices; the Anthropic Console and ElevenLabs have the real bills.{" "}
          <Link href="/app/assistant" className="text-text-accent hover:underline">
            Open the assistant
          </Link>
        </p>
      </div>
    </section>
  )
}
