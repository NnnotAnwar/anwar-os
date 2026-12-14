/**
 * zxcvbn-ts strength estimates, loaded on demand: the estimator and its
 * dictionaries are several hundred kB, so the page renders without them and
 * fetches them once, after first paint. Everything runs on the device.
 */

export type Strength = {
  /** 0 (too guessable) … 4 (very unguessable). */
  score: 0 | 1 | 2 | 3 | 4
  guessesLog10: number
  /** Offline attack on a slow hash (bcrypt, scrypt…), 10 000 guesses a second. */
  crackTime: string
  /** Online attack on a site that limits attempts, 100 guesses an hour. */
  onlineCrackTime: string
  warning: string | null
  suggestions: string[]
}

export type StrengthCheck = (password: string) => Strength

export const SCORE_LABELS = ["Very weak", "Weak", "Fair", "Strong", "Very strong"] as const

let loading: Promise<StrengthCheck> | undefined

export function loadStrengthCheck(): Promise<StrengthCheck> {
  loading ??= Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ])
    .then(([core, common, en]) => {
      const zxcvbn = new core.ZxcvbnFactory({
        translations: en.translations,
        graphs: common.adjacencyGraphs,
        dictionary: { ...common.dictionary, ...en.dictionary },
      })
      return (password: string): Strength => {
        const result = zxcvbn.check(password)
        return {
          score: result.score,
          guessesLog10: result.guessesLog10,
          crackTime: result.crackTimes.offlineSlowHashingXPerSecond.display,
          onlineCrackTime: result.crackTimes.onlineThrottlingXPerHour.display,
          warning: result.feedback.warning || null,
          suggestions: result.feedback.suggestions,
        }
      }
    })
    .catch((error: unknown) => {
      // Let a later attempt (say, after the network comes back) try again.
      loading = undefined
      throw error
    })
  return loading
}
