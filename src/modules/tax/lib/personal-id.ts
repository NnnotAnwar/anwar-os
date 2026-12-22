// The tax module never stores a personal identification number. There is no
// field for one, and the free-text fields (notes, titles) refuse text that
// looks like a Czech birth number (rodné číslo): "YYMMDD/XXXX" or
// "YYMMDD/XXX", or ten digits in a row that pass its checks (a valid month
// and day, divisible by 11). Nine digits without a slash are left alone: that
// is also what a Czech phone number looks like. Pure; client-safe.

const WITH_SLASH = /(?<!\d)(\d{2})(\d{2})(\d{2})\s?\/\s?(\d{3,4})(?!\d)/g
const TEN_DIGITS = /(?<!\d)(\d{2})(\d{2})(\d{2})(\d{4})(?!\d)/g

/** Month as written in a birth number: +50 for women, +20 / +70 for the extra series since 2004. */
function plausible(mm: string, dd: string) {
  const m = Number(mm)
  const d = Number(dd)
  const month = m > 70 ? m - 70 : m > 50 ? m - 50 : m > 20 ? m - 20 : m
  return month >= 1 && month <= 12 && d >= 1 && d <= 31
}

function divisibleBy11(digits: string) {
  // Too long for a safe float on some inputs: reduce digit by digit.
  let rest = 0
  for (const ch of digits) rest = (rest * 10 + Number(ch)) % 11
  return rest === 0
}

/** True when `text` contains something shaped like a birth number. */
export function looksLikeBirthNumber(text: string): boolean {
  for (const m of text.matchAll(WITH_SLASH)) if (plausible(m[2]!, m[3]!)) return true
  for (const m of text.matchAll(TEN_DIGITS)) if (plausible(m[2]!, m[3]!) && divisibleBy11(m[0])) return true
  return false
}

export const BIRTH_NUMBER_MESSAGE = "That looks like a birth number (rodné číslo). Personal ID numbers are never stored here: leave it out."
