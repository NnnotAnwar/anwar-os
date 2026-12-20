import "server-only"
import type Anthropic from "@anthropic-ai/sdk"
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod"
import { recordUsage } from "@/core/ai-usage"
import { ENTRY_SYSTEM, entryLine, entryOutput, MAX_ENTRY_TRANSCRIPT } from "./lib"

// One small Claude call: the transcript of a voice message to the expense bot →
// one line of the bot's entry syntax ("250 кофе"), or null when it isn't an
// entry. Only for what the bot's own parser couldn't read. The client is passed
// in (claudeClient() in production, a scripted stand-in in tests). The
// transcript is neither stored nor logged; the call's tokens are logged as usage
// (kind "entry").

/** Thinking is on by default on current models and counts toward this cap. */
const MAX_TOKENS = 2048

export async function normalizeEntry(client: Anthropic, model: string, transcript: string): Promise<string | null> {
  const text = transcript.replace(/\s+/g, " ").trim()
  if (!text || text.length > MAX_ENTRY_TRANSCRIPT) return null

  const response = await client.messages.parse({
    model,
    max_tokens: MAX_TOKENS,
    output_config: { effort: "low", format: zodOutputFormat(entryOutput) },
    system: ENTRY_SYSTEM,
    messages: [{ role: "user", content: `<transcript>\n${text}\n</transcript>` }],
  })
  await recordUsage({ kind: "entry", model: response.model || model, usage: response.usage })

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return null
  const output = response.parsed_output
  return output ? entryLine(output) : null
}
