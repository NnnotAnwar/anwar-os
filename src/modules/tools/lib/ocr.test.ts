import { describe, expect, it } from "vitest"
import {
  appendText,
  cleanupText,
  countUnsure,
  DEFAULT_LANGS,
  meanConfidence,
  normaliseLangs,
  parseSavedLangs,
  rotatedSize,
  targetSize,
  tesseractLangs,
  textFileName,
  toggleLang,
  turn,
} from "./ocr"

describe("languages", () => {
  it("builds tesseract's lang string, English last and Russian before Kazakh", () => {
    expect(tesseractLangs(["eng", "ces"])).toBe("ces+eng")
    expect(tesseractLangs(["kaz", "eng", "rus"])).toBe("rus+kaz+eng")
    expect(tesseractLangs(["eng", "ces", "rus", "kaz"])).toBe("ces+rus+kaz+eng")
    expect(tesseractLangs(["ces"])).toBe("ces")
    expect(tesseractLangs(["eng"])).toBe("eng")
  })

  it("drops unknown and duplicate codes, and falls back to English", () => {
    expect(normaliseLangs(["ces", "ces", "deu", "eng"])).toEqual(["eng", "ces"])
    expect(tesseractLangs([])).toBe("eng")
    expect(tesseractLangs(["xx"])).toBe("eng")
  })

  it("toggles a language but keeps at least one", () => {
    expect(toggleLang(["eng", "ces"], "rus")).toEqual(["eng", "ces", "rus"])
    expect(toggleLang(["eng", "ces"], "eng")).toEqual(["ces"])
    expect(toggleLang(["ces"], "ces")).toEqual(["ces"])
  })

  it("reads the saved choice, defaulting on anything odd", () => {
    expect(parseSavedLangs(null)).toEqual(DEFAULT_LANGS)
    expect(parseSavedLangs('["rus","kaz"]')).toEqual(["rus", "kaz"])
    expect(parseSavedLangs('["kaz","nope",3]')).toEqual(["kaz"])
    expect(parseSavedLangs("[]")).toEqual(DEFAULT_LANGS)
    expect(parseSavedLangs('{"eng":true}')).toEqual(DEFAULT_LANGS)
    expect(parseSavedLangs("not json")).toEqual(DEFAULT_LANGS)
  })
})

describe("targetSize", () => {
  it("shrinks huge photos to 2500 px on the long side", () => {
    expect(targetSize(4032, 3024)).toEqual({ width: 2500, height: 1875, scale: 2500 / 4032 })
    expect(targetSize(3024, 4032).height).toBe(2500)
  })

  it("leaves mid-sized images alone", () => {
    expect(targetSize(1600, 1200)).toEqual({ width: 1600, height: 1200, scale: 1 })
    expect(targetSize(2500, 100)).toEqual({ width: 2500, height: 100, scale: 1 })
  })

  it("enlarges small images, at most twice", () => {
    expect(targetSize(800, 400)).toEqual({ width: 1000, height: 500, scale: 1.25 })
    expect(targetSize(300, 100)).toEqual({ width: 600, height: 200, scale: 2 })
  })

  it("copes with empty sizes", () => {
    expect(targetSize(0, 0)).toEqual({ width: 0, height: 0, scale: 1 })
  })
})

describe("rotation", () => {
  it("turns by quarter turns and wraps", () => {
    expect(turn(0, 90)).toBe(90)
    expect(turn(270, 90)).toBe(0)
    expect(turn(0, -90)).toBe(270)
    expect(turn(180, -90)).toBe(90)
  })

  it("swaps width and height on quarter turns", () => {
    expect(rotatedSize(400, 300, 90)).toEqual({ width: 300, height: 400 })
    expect(rotatedSize(400, 300, 180)).toEqual({ width: 400, height: 300 })
  })
})

describe("cleanupText", () => {
  it("joins words hyphenated across a line break", () => {
    expect(cleanupText("Příliš žluťoučký ků-\nň úpěl")).toBe("Příliš žluťoučký kůň úpěl")
    expect(cleanupText("инфор-\nмация")).toBe("информация")
  })

  it("keeps real hyphens: before a capital, a digit or mid-line", () => {
    expect(cleanupText("Jean-\nPaul")).toBe("Jean-\nPaul")
    expect(cleanupText("2020-\n2024")).toBe("2020-\n2024")
    expect(cleanupText("well-known fact")).toBe("well-known fact")
  })

  it("trims trailing spaces and extra blank lines", () => {
    expect(cleanupText("  one  \ntwo \n\n\n\nthree\n\n")).toBe("one\ntwo\n\nthree")
    expect(cleanupText("a\r\nb")).toBe("a\nb")
  })

  it("joins the lines of a paragraph when asked, keeping paragraphs apart", () => {
    expect(cleanupText("first line\nsecond line\n\nnext para", { joinLines: true })).toBe("first line second line\n\nnext para")
  })
})

describe("appendText", () => {
  it("adds a blank line between photos", () => {
    expect(appendText("one\n", "two")).toBe("one\n\ntwo")
    expect(appendText("", " two ")).toBe("two")
    expect(appendText("one", "  ")).toBe("one")
  })
})

describe("confidence", () => {
  const lines = [
    [
      { text: "Hello", confidence: 90 },
      { text: "wrld", confidence: 40 },
    ],
    [{ text: "  ", confidence: 0 }],
    [{ text: "ok", confidence: 81 }],
  ]

  it("averages word confidence, ignoring blanks", () => {
    expect(meanConfidence(lines)).toBe(70)
    expect(meanConfidence([])).toBeNull()
  })

  it("counts unsure words", () => {
    expect(countUnsure(lines)).toBe(1)
  })
})

describe("textFileName", () => {
  it("uses the photo's name, else a default", () => {
    expect(textFileName("IMG_1234.JPG")).toBe("IMG_1234.txt")
    expect(textFileName("")).toBe("text-from-photo.txt")
    expect(textFileName(undefined)).toBe("text-from-photo.txt")
    expect(textFileName('a:b"c.png')).toBe("abc.txt")
  })
})
