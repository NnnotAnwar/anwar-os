import { isValidIBAN } from "ibantools"
import { rodnecislo } from "rodnecislo"
import { describe, expect, it } from "vitest"
import { parseAresSubject } from "./ares"
import {
  ageOn,
  checkAccountOrIban,
  checkBirthNumber,
  checkDic,
  checkIco,
  czechAccountPartValid,
  groupIban,
  ibanCheckDigits,
  icoCheckDigit,
  type Ymd,
} from "./czech-ids"

const TODAY: Ymd = { y: 2026, m: 12, d: 14 }

describe("checkIco", () => {
  it("accepts well-known company IČOs", () => {
    for (const ico of ["00006947", "45274649", "25788001", "00064581", "00023221"]) {
      expect(checkIco(ico)).toEqual({ status: "valid", ico, padded: false })
    }
  })

  it("pads 6 and 7 digits and ignores spaces", () => {
    expect(checkIco("006947")).toEqual({ status: "valid", ico: "00006947", padded: true })
    expect(checkIco("0006947")).toEqual({ status: "valid", ico: "00006947", padded: true })
    expect(checkIco("452 74 649")).toEqual({ status: "valid", ico: "45274649", padded: false })
    expect(checkIco(" 45274649 ")).toMatchObject({ status: "valid" })
  })

  it("uses (11 − remainder) mod 10 for the check digit", () => {
    // Remainder 0 → 1, remainder 1 → 0.
    expect(icoCheckDigit("0000000")).toBe(1)
    expect(icoCheckDigit("4527464")).toBe(9)
    expect(icoCheckDigit("0000694")).toBe(7)
  })

  it("explains what is wrong", () => {
    expect(checkIco("")).toEqual({ status: "empty" })
    expect(checkIco("45274648")).toMatchObject({ status: "invalid", reason: expect.stringContaining("would be 9") })
    expect(checkIco("4527464a")).toMatchObject({ status: "invalid", reason: expect.stringContaining("digits only") })
    expect(checkIco("12345")).toMatchObject({ status: "invalid", reason: expect.stringContaining("this has 5") })
    expect(checkIco("123456789")).toMatchObject({ status: "invalid", reason: expect.stringContaining("this has 9") })
    expect(checkIco("00000000").status).toBe("invalid")
  })
})

describe("checkBirthNumber", () => {
  it("reads a man born in 1985, with or without the slash", () => {
    const withSlash = checkBirthNumber("850315/1239", TODAY)
    expect(withSlash).toMatchObject({
      status: "valid",
      formatted: "850315/1239",
      birthDate: { y: 1985, m: 3, d: 15 },
      sex: "male",
      digits: 10,
      extraOffset: false,
      checksumException: false,
      age: 41,
    })
    expect(checkBirthNumber("8503151239", TODAY)).toEqual(withSlash)
    expect(checkBirthNumber(" 850315 / 1239 ", TODAY)).toEqual(withSlash)
  })

  it("reads women from the month + 50", () => {
    expect(checkBirthNumber("926105/4561", TODAY)).toMatchObject({
      status: "valid",
      birthDate: { y: 1992, m: 11, d: 5 },
      sex: "female",
      age: 34,
    })
  })

  it("reads the +20 and +70 month offsets used since 2004", () => {
    expect(checkBirthNumber("052710/7900", TODAY)).toMatchObject({
      status: "valid",
      birthDate: { y: 2005, m: 7, d: 10 },
      sex: "male",
      extraOffset: true,
    })
    expect(checkBirthNumber("057710/3219", TODAY)).toMatchObject({
      status: "valid",
      birthDate: { y: 2005, m: 7, d: 10 },
      sex: "female",
      extraOffset: true,
    })
  })

  it("refuses the +20 offset before 2004", () => {
    expect(checkBirthNumber("957301/0029", TODAY)).toMatchObject({
      status: "invalid",
      reason: expect.stringContaining("2004 or later"),
    })
  })

  it("takes 9 digits without a checksum before 1954 and 10 digits after", () => {
    expect(checkBirthNumber("481224/123", TODAY)).toMatchObject({
      status: "valid",
      birthDate: { y: 1948, m: 12, d: 24 },
      digits: 9,
      formatted: "481224/123",
    })
    expect(checkBirthNumber("540101/0010", TODAY)).toMatchObject({ status: "valid", birthDate: { y: 1954, m: 1, d: 1 } })
    expect(checkBirthNumber("000101/0020", TODAY)).toMatchObject({ status: "valid", birthDate: { y: 2000, m: 1, d: 1 } })
    expect(checkBirthNumber("600101/123", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("1953") })
  })

  it("accepts the remainder-10 exception only with check digit 0", () => {
    // 780101002 mod 11 = 10, so the check digit is 0.
    expect(checkBirthNumber("780101/0020", TODAY)).toMatchObject({ status: "valid", checksumException: true })
    expect(checkBirthNumber("780101/0021", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("check digit") })
  })

  it("allows the remainder-10 exception only for numbers issued until 1985", () => {
    // 851231006 and 860101010 both leave remainder 10.
    expect(checkBirthNumber("851231/0060", TODAY)).toMatchObject({ status: "valid", checksumException: true })
    expect(checkBirthNumber("860101/0100", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("until 1985") })
    expect(checkBirthNumber("050101/0060", TODAY)).toMatchObject({ status: "invalid" })
  })

  it("explains bad dates, lengths and check digits", () => {
    expect(checkBirthNumber("850315/1238", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("check digit") })
    expect(checkBirthNumber("230229/0045", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("February 2023") })
    expect(checkBirthNumber("851315/1234", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("month part") })
    expect(checkBirthNumber("85031512", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("this has 8") })
    expect(checkBirthNumber("85031/51239", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("first 6 digits") })
    expect(checkBirthNumber("85O315/1239", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("digits only") })
    // 2040 is in the future.
    const future = checkBirthNumber("400101/0003", TODAY)
    expect(future.status).toBe("invalid")
    expect(checkBirthNumber("", TODAY)).toEqual({ status: "empty" })
  })

  it("leaves the age out when today isn't known", () => {
    expect(checkBirthNumber("850315/1239", null)).toMatchObject({ status: "valid", age: null })
  })

  it("agrees with the rodnecislo library on valid/invalid", () => {
    // Walk a spread of numbers; the library has no 2004 rule or future check, so compare the cases both cover.
    const samples: string[] = []
    for (const yy of ["48", "55", "78", "99", "05", "12"]) {
      for (const mm of ["01", "02", "12", "52", "61", "13", "50", "25", "75"]) {
        for (const dd of ["01", "29", "31", "00"]) {
          for (const tail of ["1234", "0020", "5678", "123"]) samples.push(`${yy}${mm}${dd}${tail}`)
        }
      }
    }
    for (const sample of samples) {
      const ours = checkBirthNumber(sample, TODAY)
      const lib = rodnecislo(sample)
      // The library also takes the remainder-10 exception after 1985.
      const lateException = sample.length === 10 && Number(sample) % 11 !== 0 && lib.year() > 1985
      const libOk = lib.isValid() && !(lib.year() < 2004 && Number(sample.slice(2, 4)) % 50 > 20) && !lateException
      expect(ours.status === "valid", sample).toBe(libOk)
      if (ours.status === "valid") {
        expect(ours.birthDate).toEqual({ y: lib.year(), m: lib.month() + 1, d: lib.day() })
        expect(ours.sex).toBe(lib.isFemale() ? "female" : "male")
      }
    }
  })
})

describe("ageOn", () => {
  it("turns a year older on the birthday itself", () => {
    expect(ageOn({ y: 2000, m: 6, d: 15 }, { y: 2026, m: 6, d: 14 })).toBe(25)
    expect(ageOn({ y: 2000, m: 6, d: 15 }, { y: 2026, m: 6, d: 15 })).toBe(26)
    expect(ageOn({ y: 2000, m: 2, d: 29 }, { y: 2026, m: 3, d: 1 })).toBe(26)
  })
})

describe("checkDic", () => {
  it("reads a company DIČ as CZ + IČO", () => {
    expect(checkDic("CZ45274649", TODAY)).toMatchObject({ status: "valid", kind: "company", ico: "45274649", dic: "CZ45274649" })
    expect(checkDic("cz 00006947", TODAY)).toMatchObject({ status: "valid", kind: "company", ico: "00006947" })
    expect(checkDic("CZ45274648", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("IČO") })
  })

  it("adds a missing CZ", () => {
    expect(checkDic("45274649", TODAY)).toMatchObject({ status: "valid", dic: "CZ45274649", addedPrefix: true })
  })

  it("reads a person's DIČ as CZ + rodné číslo", () => {
    expect(checkDic("CZ8503151239", TODAY)).toMatchObject({ status: "valid", kind: "person" })
    expect(checkDic("CZ481224123", TODAY)).toMatchObject({ status: "valid", kind: "person" })
    expect(checkDic("CZ8503151238", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("check digit") })
  })

  it("knows the 699 numbers for people without a rodné číslo", () => {
    expect(checkDic("CZ699001234", TODAY)).toMatchObject({ status: "valid", kind: "special" })
    expect(checkDic("CZ600101123", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("neither") })
  })

  it("refuses other countries and wrong lengths", () => {
    expect(checkDic("SK2020317068", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("starts with CZ") })
    expect(checkDic("CZ1234567", TODAY)).toMatchObject({ status: "invalid", reason: expect.stringContaining("this has 7") })
  })
})

describe("Czech accounts and IBAN", () => {
  it("applies the weighted mod 11", () => {
    expect(czechAccountPartValid("2000145399")).toBe(true)
    expect(czechAccountPartValid("19")).toBe(true)
    expect(czechAccountPartValid("2000145398")).toBe(false)
  })

  it("computes ISO 7064 check digits", () => {
    expect(ibanCheckDigits("CZ", "08000000192000145399")).toBe("65")
    // The ISO 13616 example.
    expect(ibanCheckDigits("GB", "WEST12345698765432")).toBe("82")
  })

  it("turns the textbook account into its IBAN (ČNB/Wikipedia example)", () => {
    const result = checkAccountOrIban("19-2000145399/0800")
    expect(result).toMatchObject({
      status: "valid",
      from: "account",
      iban: "CZ6508000000192000145399",
      formatted: "19-2000145399/0800",
      prefix: "19",
      number: "2000145399",
      bankCode: "0800",
      bank: { name: "Česká spořitelna, a.s.", bic: "GIBACZPX" },
    })
    expect(groupIban("CZ6508000000192000145399")).toBe("CZ65 0800 0000 1920 0014 5399")
  })

  it("turns an IBAN back into the account, spaces and case aside", () => {
    expect(checkAccountOrIban("cz65 0800 0000 1920 0014 5399")).toMatchObject({
      status: "valid",
      from: "iban",
      formatted: "19-2000145399/0800",
      iban: "CZ6508000000192000145399",
    })
  })

  it("builds IBANs that ibantools agrees with", () => {
    for (const account of ["2000145399/0800", "19-2000145399/0800", "123-1234567899/0100", "2400000017/2010", "123/0300"]) {
      const result = checkAccountOrIban(account)
      if (result.status !== "valid") throw new Error(`${account}: ${JSON.stringify(result)}`)
      expect(isValidIBAN(result.iban), account).toBe(true)
      expect(checkAccountOrIban(result.iban)).toMatchObject({ status: "valid", formatted: result.formatted })
    }
  })

  it("explains bad accounts", () => {
    expect(checkAccountOrIban("2000145399")).toMatchObject({ status: "invalid", reason: expect.stringContaining("bank code") })
    expect(checkAccountOrIban("2000145398/0800")).toMatchObject({ status: "invalid", reason: expect.stringContaining("checksum") })
    expect(checkAccountOrIban("18-2000145399/0800")).toMatchObject({ status: "invalid", reason: expect.stringContaining("prefix") })
    expect(checkAccountOrIban("2000145399/080")).toMatchObject({ status: "invalid", reason: expect.stringContaining("4 digits") })
    expect(checkAccountOrIban("1234567-2000145399/0800")).toMatchObject({ status: "invalid", reason: expect.stringContaining("6 digits") })
    expect(checkAccountOrIban("10/0800")).toMatchObject({ status: "invalid", reason: expect.stringContaining("two digits") })
    expect(checkAccountOrIban("19–2000145399/0800")).toMatchObject({ status: "valid" })
  })

  it("keeps a checksum-valid account with an unknown bank code, without a bank name", () => {
    expect(checkAccountOrIban("2000145399/0001")).toMatchObject({ status: "valid", bank: null })
  })

  it("explains bad IBANs and recognises foreign ones", () => {
    expect(checkAccountOrIban("CZ6608000000192000145399")).toMatchObject({ status: "invalid", reason: expect.stringContaining("check digits") })
    expect(checkAccountOrIban("CZ650800000019200014539")).toMatchObject({ status: "invalid", reason: expect.stringContaining("24") })
    expect(checkAccountOrIban("DE89 3704 0044 0532 0130 00")).toEqual({ status: "foreign", iban: "DE89370400440532013000", country: "DE" })
    expect(checkAccountOrIban("DE89370400440532013001")).toMatchObject({ status: "invalid" })
    expect(checkAccountOrIban("SK31 1200 0000 1987 4263 7541")).toMatchObject({ status: "foreign", country: "SK" })
  })
})

describe("parseAresSubject", () => {
  const base = {
    ico: "45274649",
    obchodniJmeno: "ČEZ, a. s.",
    sidlo: { textovaAdresa: "Duhová 1444/2, Michle, 14000 Praha 4" },
    pravniForma: "121",
    datumVzniku: "1992-05-06",
    dic: "CZ45274649",
    primarniZdroj: "ros",
    seznamRegistraci: { stavZdrojeRos: "AKTIVNI", stavZdrojeDph: "AKTIVNI", stavZdrojeIr: "NEEXISTUJICI" },
  }

  it("reads the fields shown", () => {
    expect(parseAresSubject(base)).toEqual({
      ico: "45274649",
      name: "ČEZ, a. s.",
      legalForm: { code: "121", cs: "Akciová společnost", en: "Joint-stock company" },
      address: "Duhová 1444/2, Michle, 14000 Praha 4",
      dic: "CZ45274649",
      vatPayer: true,
      established: "1992-05-06",
      ceased: null,
      status: "active",
      insolvency: false,
    })
  })

  it("spots liquidation, ceased subjects and insolvency", () => {
    expect(parseAresSubject({ ...base, obchodniJmeno: "MESTEX, a.s. v likvidaci" })?.status).toBe("liquidation")
    expect(parseAresSubject({ ...base, datumZaniku: "2020-01-31" })?.status).toBe("ceased")
    expect(
      parseAresSubject({ ...base, seznamRegistraci: { stavZdrojeRos: "ZANIKLY" } })?.status,
    ).toBe("ceased")
    expect(parseAresSubject({ ...base, seznamRegistraci: { stavZdrojeIr: "AKTIVNI" } })?.insolvency).toBe(true)
  })

  it("falls back to the delivery address and rejects junk", () => {
    const noSeat = { ...base, sidlo: undefined }
    expect(
      parseAresSubject({ ...noSeat, adresaDorucovaci: { radekAdresy1: "Letenská 525/15", radekAdresy3: "11800 Praha 1" } })?.address,
    ).toBe("Letenská 525/15, 11800 Praha 1")
    expect(parseAresSubject({ kod: "NENALEZENO" })).toBeNull()
    expect(parseAresSubject(null)).toBeNull()
  })
})
