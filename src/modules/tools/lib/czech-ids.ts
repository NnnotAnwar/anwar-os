// Czech identifiers: IČO (company ID), DIČ (tax ID), rodné číslo (birth number)
// and bank account numbers with their IBAN. Pure functions, no network.

import { ValidationErrorsIBAN, validateIBAN } from "ibantools"
import { CZECH_BANKS, type CzechBank } from "./czech-bank-codes"

/** Removes spaces of every kind (people paste "452 74 649" or non-breaking spaces). */
function stripSpaces(raw: string): string {
  return raw.replace(/[\s   ]+/g, "")
}

// ---------------------------------------------------------------------------
// IČO

/**
 * The check digit for the first 7 digits of an IČO: weights 8…2, sum mod 11,
 * then (11 − remainder) mod 10, so remainder 0 gives 1 and remainder 1 gives 0.
 */
export function icoCheckDigit(first7: string): number {
  let sum = 0
  for (let i = 0; i < 7; i++) sum += Number(first7[i]) * (8 - i)
  return (11 - (sum % 11)) % 10
}

export type IcoCheck =
  | { status: "empty" }
  | { status: "invalid"; reason: string }
  | { status: "valid"; ico: string; padded: boolean }

export function checkIco(raw: string): IcoCheck {
  const value = stripSpaces(raw)
  if (value === "") return { status: "empty" }
  if (!/^\d+$/.test(value)) return { status: "invalid", reason: "An IČO has digits only." }
  if (value.length > 8) return { status: "invalid", reason: `An IČO has 8 digits; this has ${value.length}.` }
  if (value.length < 6) {
    return { status: "invalid", reason: `An IČO has 8 digits (older ones are written with 6 or 7); this has ${value.length}.` }
  }
  const ico = value.padStart(8, "0")
  const expected = icoCheckDigit(ico.slice(0, 7))
  if (Number(ico[7]) !== expected) {
    return {
      status: "invalid",
      reason: `The check digit doesn’t match: with these first 7 digits the last one would be ${expected}. Probably a typo.`,
    }
  }
  return { status: "valid", ico, padded: ico !== value }
}

// ---------------------------------------------------------------------------
// Rodné číslo

export type Ymd = { y: number; m: number; d: number }

export type BirthNumberCheck =
  | { status: "empty" }
  | { status: "invalid"; reason: string }
  | {
      status: "valid"
      /** YYMMDD/XXXX (or /XXX for 9 digits). */
      formatted: string
      birthDate: Ymd
      sex: "female" | "male"
      digits: 9 | 10
      /** The month has the extra +20 used since 2004. */
      extraOffset: boolean
      /** Passed through the remainder-10 exception (check digit 0). */
      checksumException: boolean
      /** Full years on `today`, or null when today isn't known (server render). */
      age: number | null
    }

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function compareYmd(a: Ymd, b: Ymd): number {
  return a.y - b.y || a.m - b.m || a.d - b.d
}

/** Age in full years: in Czechia you turn a year older at the start of your birthday. */
export function ageOn(birth: Ymd, today: Ymd): number {
  let age = today.y - birth.y
  if (today.m < birth.m || (today.m === birth.m && today.d < birth.d)) age--
  return age
}

/** Remainder of a long digit string mod n without big numbers. */
function modDigits(digits: string, n: number): number {
  let rest = 0
  for (const ch of digits) rest = (rest * 10 + Number(ch)) % n
  return rest
}

/** Remainder-10 numbers ended with FSÚ regulation Č. Vk. 2898/1985, so births up to 1985 can carry one. */
const REMAINDER_10_LAST_YEAR = 1985

/**
 * Reads a Czech (or Slovak, same rules) birth number. `today` limits the date
 * to the past and gives the age; pass null where the date isn't known yet.
 */
export function checkBirthNumber(raw: string, today: Ymd | null): BirthNumberCheck {
  const value = stripSpaces(raw)
  if (value === "") return { status: "empty" }
  if (!/^[\d/]+$/.test(value)) return { status: "invalid", reason: "A rodné číslo has digits only, with an optional slash." }
  const match = /^(\d{2})(\d{2})(\d{2})\/?(\d{3,4})$/.exec(value)
  if (!match) {
    const count = value.replace(/\//g, "").length
    if (value.includes("/") && /^\d+\/\d+$/.test(value) && value.indexOf("/") !== 6) {
      return { status: "invalid", reason: "The slash goes after the first 6 digits: YYMMDD/XXXX." }
    }
    return { status: "invalid", reason: `A rodné číslo has 10 digits (9 if issued before 1954); this has ${count}.` }
  }
  const [, yy, mm, dd, tail] = match as unknown as [string, string, string, string, string]
  const digits = tail.length === 4 ? 10 : 9
  const yy2 = Number(yy)

  let year: number
  if (digits === 9) {
    if (yy2 > 53) {
      return {
        status: "invalid",
        reason: `9-digit numbers were issued only until 1953. Someone born in 19${yy} has a 10-digit number.`,
      }
    }
    year = 1900 + yy2
  } else {
    year = yy2 >= 54 ? 1900 + yy2 : 2000 + yy2
  }

  let month = Number(mm)
  let sex: "female" | "male" = "male"
  if (month > 50) {
    sex = "female"
    month -= 50
  }
  let extraOffset = false
  if (month > 20) {
    extraOffset = true
    month -= 20
  }
  if (month < 1 || month > 12) {
    return {
      status: "invalid",
      reason: `${mm} can’t be the month part: it’s 01–12 (men) or 51–62 (women), plus 20 for some numbers since 2004.`,
    }
  }
  if (extraOffset && year < 2004) {
    return {
      status: "invalid",
      reason: `The month part ${mm} uses the +20 offset, which exists only for people born in 2004 or later.`,
    }
  }
  const day = Number(dd)
  if (day < 1 || day > daysInMonth(year, month)) {
    return { status: "invalid", reason: `Day ${dd} doesn’t exist in ${monthName(month)} ${year}.` }
  }
  const birthDate = { y: year, m: month, d: day }
  if (today && compareYmd(birthDate, today) > 0) {
    return { status: "invalid", reason: `That reads as a birth date of ${formatYmd(birthDate)}, which is in the future.` }
  }

  let checksumException = false
  if (digits === 10) {
    const all = yy + mm + dd + tail
    if (modDigits(all, 11) !== 0) {
      // Remainder 10 with check digit 0 was a rare exception (about a thousand
      // numbers); the Federal Statistical Office stopped issuing them in 1985.
      const first9 = modDigits(all.slice(0, 9), 11)
      if (first9 === 10 && all[9] === "0" && year <= REMAINDER_10_LAST_YEAR) checksumException = true
      else if (first9 === 10 && all[9] === "0") {
        return {
          status: "invalid",
          reason: `The check digit doesn’t match: a 10-digit rodné číslo divides by 11. Check digit 0 after remainder 10 was allowed only until ${REMAINDER_10_LAST_YEAR}.`,
        }
      } else {
        return {
          status: "invalid",
          reason: "The check digit doesn’t match: a 10-digit rodné číslo divides by 11. Probably a typo.",
        }
      }
    }
  }

  return {
    status: "valid",
    formatted: `${yy}${mm}${dd}/${tail}`,
    birthDate,
    sex,
    digits,
    extraOffset,
    checksumException,
    age: today ? ageOn(birthDate, today) : null,
  }
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

function monthName(m: number): string {
  return MONTHS[m - 1] ?? String(m)
}

/** "6 May 1992": plain and unambiguous for any reader. */
export function formatYmd({ y, m, d }: Ymd): string {
  return `${d} ${monthName(m)} ${y}`
}

// ---------------------------------------------------------------------------
// DIČ

export type DicCheck =
  | { status: "empty" }
  | { status: "invalid"; reason: string }
  | {
      status: "valid"
      dic: string
      kind: "company" | "person" | "special"
      /** The IČO inside a company DIČ, for the ARES lookup. */
      ico?: string
      note: string
      /** The CZ prefix was missing and added. */
      addedPrefix: boolean
    }

export function checkDic(raw: string, today: Ymd | null): DicCheck {
  let value = stripSpaces(raw).toUpperCase()
  if (value === "") return { status: "empty" }
  let addedPrefix = false
  if (/^\d/.test(value)) {
    value = `CZ${value}`
    addedPrefix = true
  }
  if (!value.startsWith("CZ")) {
    return { status: "invalid", reason: "A Czech DIČ starts with CZ. Other EU VAT numbers start with their own country code." }
  }
  const digits = value.slice(2)
  if (!/^\d+$/.test(digits)) return { status: "invalid", reason: "After CZ a DIČ has digits only." }
  if (digits.length < 8 || digits.length > 10) {
    return { status: "invalid", reason: `After CZ a DIČ has 8, 9 or 10 digits; this has ${digits.length}.` }
  }
  const dic = `CZ${digits}`

  if (digits.length === 8) {
    const ico = checkIco(digits)
    if (ico.status !== "valid") {
      return { status: "invalid", reason: "An 8-digit DIČ is CZ + the company’s IČO, and that IČO fails its checksum." }
    }
    return { status: "valid", dic, kind: "company", ico: digits, note: "CZ + IČO: the DIČ of a company or other legal entity.", addedPrefix }
  }

  if (digits.length === 9 && digits.startsWith("699")) {
    return {
      status: "valid",
      dic,
      kind: "special",
      note: "A DIČ starting with 699 is assigned by the tax office to people without a Czech rodné číslo. It has no checksum, so only the format is checked.",
      addedPrefix,
    }
  }

  const person = checkBirthNumber(digits, today)
  if (person.status !== "valid") {
    return {
      status: "invalid",
      reason:
        digits.length === 9
          ? "A 9-digit DIČ is either CZ + a rodné číslo from before 1954 or CZ699… for people without one. This is neither."
          : `A 10-digit DIČ is CZ + the person’s rodné číslo, and this one doesn’t work: ${person.status === "invalid" ? lowerFirst(person.reason) : ""}`,
    }
  }
  return {
    status: "valid",
    dic,
    kind: "person",
    note:
      digits.length === 9
        ? "CZ + a rodné číslo from before 1954 (9 digits, no checksum): the DIČ of a self-employed person."
        : "CZ + the person’s rodné číslo: the DIČ of a self-employed person. It contains their birth date.",
    addedPrefix,
  }
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

// ---------------------------------------------------------------------------
// Bank accounts and IBAN

const NUMBER_WEIGHTS = [6, 3, 7, 9, 10, 5, 8, 4, 2, 1]

/**
 * The ČNB mod-11 check (decree 169/2011): the digits, right-aligned, times the
 * weights 6, 3, 7, 9, 10, 5, 8, 4, 2, 1 must add up to a multiple of 11. The
 * prefix uses the last six weights.
 */
export function czechAccountPartValid(digits: string): boolean {
  const padded = digits.padStart(10, "0")
  let sum = 0
  for (let i = 0; i < 10; i++) sum += Number(padded[i]) * NUMBER_WEIGHTS[i]!
  return sum % 11 === 0
}

/** ISO 7064 mod 97-10 check digits for a country code and BBAN. */
export function ibanCheckDigits(country: string, bban: string): string {
  const rest = 98 - modDigits(toIbanDigits(`${bban}${country}00`), 97)
  return String(rest).padStart(2, "0")
}

function toIbanDigits(text: string): string {
  return text.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55))
}

/** A whole IBAN passes mod 97 when the rearranged number leaves remainder 1. */
export function ibanMod97Valid(iban: string): boolean {
  return modDigits(toIbanDigits(iban.slice(4) + iban.slice(0, 4)), 97) === 1
}

/** IBAN in groups of four for reading; copy the electronic form without spaces. */
export function groupIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, "$1 ")
}

export type CzechAccount = {
  prefix: string
  number: string
  bankCode: string
  bank: CzechBank | null
  /** "19-2000145399/0800", leading zeros dropped. */
  formatted: string
  /** Electronic form, no spaces. */
  iban: string
}

export type AccountCheck =
  | { status: "empty" }
  | { status: "invalid"; reason: string }
  | ({ status: "valid"; from: "account" | "iban" } & CzechAccount)
  /** A valid IBAN from another country: nothing to convert. */
  | { status: "foreign"; iban: string; country: string }

function stripZeros(digits: string): string {
  return digits.replace(/^0+(?=\d)/, "")
}

function buildAccount(prefix: string, number: string, bankCode: string): CzechAccount {
  // An empty or all-zero prefix means none.
  const p = /^0*$/.test(prefix) ? "" : stripZeros(prefix)
  const n = stripZeros(number)
  const bban = `${bankCode}${prefix.padStart(6, "0")}${number.padStart(10, "0")}`
  return {
    prefix: p,
    number: n,
    bankCode,
    bank: CZECH_BANKS[bankCode] ?? null,
    formatted: `${p ? `${p}-` : ""}${n}/${bankCode}`,
    iban: `CZ${ibanCheckDigits("CZ", bban)}${bban}`,
  }
}

function checkAccountParts(prefix: string, number: string): string | null {
  if (prefix && !czechAccountPartValid(prefix)) {
    return "The prefix (the part before the dash) fails the bank checksum. Probably a typo."
  }
  if ((number.match(/[1-9]/g) ?? []).length < 2) {
    return "The account number needs at least two digits other than zero."
  }
  if (!czechAccountPartValid(number)) {
    return "The account number fails the bank checksum (weights 6, 3, 7, 9, 10, 5, 8, 4, 2, 1). Probably a typo."
  }
  return null
}

/** Reads "[prefix-]number/bank code" or an IBAN, whichever was typed. */
export function checkAccountOrIban(raw: string): AccountCheck {
  const value = stripSpaces(raw).replace(/[‐‑‒–—−]/g, "-").toUpperCase()
  if (value === "") return { status: "empty" }
  if (/^[A-Z]{2}/.test(value)) return checkIban(value)
  return checkCzechAccount(value)
}

function checkCzechAccount(value: string): AccountCheck {
  if (!/^[\d/-]+$/.test(value)) {
    return { status: "invalid", reason: "Use digits, an optional dash after the prefix, and a slash before the bank code." }
  }
  if (!value.includes("/")) {
    return { status: "invalid", reason: "Add the 4-digit bank code after a slash, like 2000145399/0800." }
  }
  const match = /^(?:(\d+)-)?(\d+)\/(\d+)$/.exec(value)
  if (!match) return { status: "invalid", reason: "Write it as prefix-number/bank code, like 19-2000145399/0800. The prefix is optional." }
  const [, prefix = "", number, bankCode] = match as unknown as [string, string | undefined, string, string]
  if (bankCode.length !== 4) return { status: "invalid", reason: `The bank code after the slash has 4 digits; this has ${bankCode.length}.` }
  if (prefix.length > 6) return { status: "invalid", reason: `The prefix before the dash has at most 6 digits; this has ${prefix.length}.` }
  if (number.length > 10) return { status: "invalid", reason: `The account number has at most 10 digits; this has ${number.length}.` }
  const problem = checkAccountParts(prefix, number)
  if (problem) return { status: "invalid", reason: problem }
  return { status: "valid", from: "account", ...buildAccount(prefix, number, bankCode) }
}

function checkIban(value: string): AccountCheck {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(value)) {
    return { status: "invalid", reason: "An IBAN is a country code, two check digits, then letters and digits." }
  }
  const country = value.slice(0, 2)
  if (country !== "CZ") return checkForeignIban(value, country)
  if (value.length !== 24) {
    return { status: "invalid", reason: `A Czech IBAN has 24 characters; this has ${value.length}.` }
  }
  if (!/^\d+$/.test(value.slice(2))) return { status: "invalid", reason: "After CZ a Czech IBAN has digits only." }
  if (!ibanMod97Valid(value)) {
    return { status: "invalid", reason: "The IBAN check digits (the two after CZ) don’t match. Probably a typo." }
  }
  const bankCode = value.slice(4, 8)
  const prefix = value.slice(8, 14)
  const number = value.slice(14)
  const problem = checkAccountParts(prefix === "000000" ? "" : prefix, number)
  if (problem) return { status: "invalid", reason: `The IBAN checks out, but the account inside doesn’t: ${lowerFirst(problem)}` }
  return { status: "valid", from: "iban", ...buildAccount(prefix, number, bankCode) }
}

/** Other countries: ibantools knows each one's length and format. */
function checkForeignIban(value: string, country: string): AccountCheck {
  const { valid, errorCodes } = validateIBAN(value)
  if (valid) return { status: "foreign", iban: value, country }
  const has = (code: ValidationErrorsIBAN) => errorCodes.includes(code)
  const reason = has(ValidationErrorsIBAN.NoIBANCountry)
    ? `${country} isn’t a country that uses IBANs.`
    : has(ValidationErrorsIBAN.WrongBBANLength)
      ? `An IBAN from ${country} has a different length.`
      : has(ValidationErrorsIBAN.WrongBBANFormat)
        ? `The account part doesn’t have the format ${country} uses.`
        : has(ValidationErrorsIBAN.WrongAccountBankBranchChecksum)
          ? "The account inside fails its national checksum. Probably a typo."
          : "The IBAN check digits don’t match (mod 97). Probably a typo."
  return { status: "invalid", reason }
}
