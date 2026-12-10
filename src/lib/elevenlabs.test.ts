import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const { transcriber, VoiceApiError, voiceConfig, voiceCostMicroUsd } = await import("./elevenlabs")

afterEach(() => vi.unstubAllGlobals())

describe("voiceConfig", () => {
  it("is off without a key and has cheap, capped defaults", () => {
    expect(voiceConfig({})).toEqual({ apiKey: null, model: "scribe_v3", monthlyLimitMinutes: 120 })
  })

  it("reads the key, the model and the cap; 0 means no cap", () => {
    expect(voiceConfig({ ELEVENLABS_API_KEY: " k ", VOICE_MODEL: "scribe_v2", VOICE_MONTHLY_LIMIT_MINUTES: "300" })).toEqual({
      apiKey: "k",
      model: "scribe_v2",
      monthlyLimitMinutes: 300,
    })
    expect(voiceConfig({ VOICE_MONTHLY_LIMIT_MINUTES: "0" }).monthlyLimitMinutes).toBeNull()
    expect(voiceConfig({ VOICE_MONTHLY_LIMIT_MINUTES: "lots" }).monthlyLimitMinutes).toBe(120)
    expect(voiceConfig({ VOICE_MODEL: "bad model!" }).model).toBe("scribe_v3")
  })
})

describe("voiceCostMicroUsd", () => {
  it("prices audio at $0.20 an hour, per second", () => {
    expect(voiceCostMicroUsd(3600)).toBe(200_000)
    expect(voiceCostMicroUsd(300)).toBe(16_667)
    expect(voiceCostMicroUsd(-5)).toBe(0)
  })
})

describe("the ElevenLabs transcriber", () => {
  const audio = new Uint8Array([79, 103, 103, 83])

  it("posts the file as multipart with the key, no language (auto-detect)", async () => {
    const fetch = vi.fn(async () => Response.json({ text: " Ahoj ", language_code: "ces", language_probability: 0.98, audio_duration_secs: 4.2 }))
    vi.stubGlobal("fetch", fetch)
    const result = await transcriber()({ audio, mime: "audio/ogg", model: "scribe_v3", apiKey: "k" })
    expect(result).toEqual({ text: " Ahoj ", language: "ces", seconds: 4.2 })
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text")
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({ "xi-api-key": "k" })
    const form = init.body as FormData
    expect(form.get("model_id")).toBe("scribe_v3")
    expect(form.has("language_code")).toBe(false)
    const file = form.get("file") as File
    expect(file.name).toBe("voice.ogg")
    expect(file.type).toBe("audio/ogg")
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(audio)
  })

  it("turns refusals into a sentence the owner can act on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    for (const [status, words] of [
      [401, "ELEVENLABS_API_KEY"],
      [429, "busy"],
      [422, "couldn't read"],
    ] as const) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: [] }), { status })))
      const failure = transcriber()({ audio, mime: "audio/ogg", model: "scribe_v3", apiKey: "k" })
      await expect(failure).rejects.toBeInstanceOf(VoiceApiError)
      await expect(failure).rejects.toThrow(words)
    }
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))))
    await expect(transcriber()({ audio, mime: "audio/ogg", model: "scribe_v3", apiKey: "k" })).rejects.toThrow("Couldn't reach ElevenLabs")
  })
})
