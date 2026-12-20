import "server-only"
import { transcribeVoice, voiceInput } from "@/core/voice"
import { osbotUploadRoute, parseInput } from "./api"

// Voice messages from osbot: the bot downloads the recording from Telegram and
// sends it here; the shared transcription (src/core/voice.ts: ElevenLabs, the
// 5-minute and monthly caps, seconds logged as usage) turns it into text, which
// the bot then handles like a typed message. Nothing is stored.

export { transcribeVoice, voiceInput, type VoiceReply } from "@/core/voice"

/** POST voice { audio, mime?, duration } → { text, language, seconds }. */
export const voicePOST = osbotUploadRoute(async ({ body, owner }) => transcribeVoice(owner, parseInput(voiceInput, body)))
