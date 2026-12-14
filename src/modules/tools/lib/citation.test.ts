import { describe, expect, it } from "vitest"
import {
  apaCreators,
  emptySource,
  formatReference,
  inTextNameDate,
  initials,
  isoCreators,
  missingFields,
  normalizeDoi,
  orderReferences,
  pageRange,
  parseSaved,
  sourceFromCsl,
  toHtml,
  toPlain,
  type Creator,
  type FormatOptions,
  type Source,
} from "./citation"

const person = (family: string, given: string): Creator => ({ kind: "person", family, given })
const org = (name: string): Creator => ({ kind: "org", name })
const src = (patch: Partial<Source>): Source => ({ ...emptySource(patch.type ?? "book"), ...patch })

const NUMERIC_CS: FormatOptions = { style: "iso-numeric", lang: "cs", caps: true }
const NUMERIC_EN: FormatOptions = { style: "iso-numeric", lang: "en", caps: true }
const NAME_DATE_CS: FormatOptions = { style: "iso-name-date", lang: "cs", caps: true }
const APA: FormatOptions = { style: "apa", lang: "en", caps: false }

const plain = (s: Source, o: FormatOptions) => toPlain(formatReference(s, o))
const italics = (s: Source, o: FormatOptions) =>
  formatReference(s, o)
    .filter((r) => r.italic)
    .map((r) => r.text)

describe("ISO 690 creators", () => {
  // MZK guide (2026-03), "5 a méně tvůrců" / "6 a více tvůrců":
  // https://www.mzk.cz/sites/default/files/2026-03/Citace%20-%20CSN%20ISO%20690%20-%20vyd.%202022.pdf
  it("joins up to five with semicolons and 'a'", () => {
    expect(isoCreators([person("Kotasová Adámková", "Marie"), person("Velčovský", "Tom")], "cs", true)).toBe(
      "KOTASOVÁ ADÁMKOVÁ, Marie a VELČOVSKÝ, Tom",
    )
    expect(isoCreators([person("Palička", "Jan"), person("Mls", "Martin"), person("Jaroš", "Jan")], "cs", true)).toBe(
      "PALIČKA, Jan; MLS, Martin a JAROŠ, Jan",
    )
  })

  it("lists the first five and 'et al.' from six", () => {
    const six = [
      person("Bělohlav", "Vojtěch"),
      person("Jirout", "Tomáš"),
      person("Elster", "Josef"),
      person("Liška", "Jiří"),
      person("Nedbalová", "Linda"),
      person("Šesták", "Petr"),
    ]
    expect(isoCreators(six, "cs", true)).toBe("BĚLOHLAV, Vojtěch; JIROUT, Tomáš; ELSTER, Josef; LIŠKA, Jiří; NEDBALOVÁ, Linda et al.")
  })

  it("keeps a sub-unit in lower case after an organisation in capitals", () => {
    expect(isoCreators([org("Univerzita Karlova: Filozofická fakulta")], "cs", true)).toBe("UNIVERZITA KARLOVA: Filozofická fakulta")
  })

  it("can leave surnames as typed", () => {
    expect(isoCreators([person("Novák", "Jan")], "cs", false)).toBe("Novák, Jan")
  })
})

describe("ČSN ISO 690, numeric system", () => {
  it("formats a printed book with an edition and a series", () => {
    // MZK guide, "Tištěná monografie - příklad" (HAKALOVÁ).
    const book = src({
      authors: [person("Hakalová", "Jana"), person("Pšenková", "Yvetta"), person("Kryšková", "Šárka")],
      title: "Daňová evidence podnikatelů a jednoduché účetnictví neziskových subjektů",
      edition: "4., aktualizované vydání",
      series: "Daně",
      place: "Praha",
      publisher: "Wolters Kluwer",
      date: "2025",
      isbn: "978-80-7676-958-8",
    })
    expect(plain(book, NUMERIC_CS)).toBe(
      "HAKALOVÁ, Jana; PŠENKOVÁ, Yvetta a KRYŠKOVÁ, Šárka. Daňová evidence podnikatelů a jednoduché účetnictví neziskových subjektů. 4., aktualizované vydání. Daně. Praha: Wolters Kluwer, 2025. ISBN 978-80-7676-958-8.",
    )
    expect(italics(book, NUMERIC_CS)).toEqual(["Daňová evidence podnikatelů a jednoduché účetnictví neziskových subjektů"])
  })

  it("formats a book with a subtitle", () => {
    // MZK guide, "Tištěná monografie - příklad" (PROKOP).
    const book = src({
      authors: [person("Prokop", "Daniel")],
      title: "Slepé skvrny",
      subtitle: "o chudobě, vzdělávání, populismu a dalších výzvách české společnosti",
      place: "Brno",
      publisher: "Host",
      date: "2019",
      isbn: "978-80-7577-991-5",
    })
    expect(plain(book, NUMERIC_CS)).toBe(
      "PROKOP, Daniel. Slepé skvrny: o chudobě, vzdělávání, populismu a dalších výzvách české společnosti. Brno: Host, 2019. ISBN 978-80-7577-991-5.",
    )
  })

  it("formats an e-book with a DOI", () => {
    // ČVUT library, "Příklady citací podle ČSN ISO 690 (4. vyd., 2022)" (LECH):
    // https://knihovna.cvut.cz/seminare-a-vyuka/jak-psat/jak-citovat?view=article&id=399:priklady-citaci-podle-csn-iso-690-4-vyd-2022&catid=12:seminare-a-vyuka
    const book = src({
      authors: [person("Lech", "Richard")],
      title: "Fundamental principles of engineering nanometrology",
      online: true,
      place: "Oxford",
      publisher: "Elsevier",
      date: "2010",
      isbn: "978-0-08-096454-6",
      doi: "10.1016/C2009-0-20339-4",
      accessed: "2024-02-24",
    })
    expect(plain(book, NUMERIC_CS)).toBe(
      "LECH, Richard. Fundamental principles of engineering nanometrology. Online. Oxford: Elsevier, 2010. ISBN 978-0-08-096454-6. Dostupné z: https://doi.org/10.1016/C2009-0-20339-4. [cit. 2024-02-24].",
    )
  })

  it("formats a chapter with editors, a series and pages", () => {
    // MZK guide, "Příspěvek ve sborníku - příklad" (NORMAN), with the guide's "@" read as "©".
    const chapter = src({
      type: "chapter",
      authors: [person("Norman", "Robert A."), person("Brennan", "Patrick")],
      title: "Integrative management of statis dermatitis",
      editors: [person("Norman", "Robert A."), person("Shenefelt", "Philip D."), person("Rupani", "Reena N.")],
      container: "Integrative dermatology",
      series: "Weil integrative medicine library",
      place: "Oxford",
      publisher: "Oxford University Press",
      date: "© 2014",
      pages: "434-438",
      isbn: "978-0-19-990792-2",
    })
    expect(plain(chapter, NUMERIC_CS)).toBe(
      "NORMAN, Robert A. a BRENNAN, Patrick. Integrative management of statis dermatitis. In: NORMAN, Robert A.; SHENEFELT, Philip D. a RUPANI, Reena N. (ed.). Integrative dermatology. Weil integrative medicine library. Oxford: Oxford University Press, © 2014, s. 434–438. ISBN 978-0-19-990792-2.",
    )
    expect(italics(chapter, NUMERIC_CS)).toEqual(["Integrative dermatology"])
  })

  it("uses English connectives for an English-language thesis", () => {
    // ČVUT library examples, chapter in a book (LONKA).
    const chapter = src({
      type: "chapter",
      authors: [person("Lonka", "Kirsti")],
      title: "Helping doctoral students to finish their theses",
      editors: [person("Björk", "Lennart"), person("Bräuer", "Gerd"), person("Reinecker", "Lotte"), person("Jörgensen", "Peter Stray")],
      container: "Teaching academic writing in European higher education",
      place: "Dordrecht",
      publisher: "Kluwer Academic",
      date: "2003",
      pages: "113-131",
      isbn: "1-4020-1208-X",
    })
    expect(plain(chapter, NUMERIC_EN)).toBe(
      "LONKA, Kirsti. Helping doctoral students to finish their theses. In: BJÖRK, Lennart; BRÄUER, Gerd; REINECKER, Lotte and JÖRGENSEN, Peter Stray (eds.). Teaching academic writing in European higher education. Dordrecht: Kluwer Academic, 2003, pp. 113–131. ISBN 1-4020-1208-X.",
    )
  })

  it("formats a printed journal article", () => {
    // MZK guide, "Článek v tištěném časopise – příklad dle základní příručky" (SOSNA).
    const article = src({
      type: "article",
      authors: [person("Sosna", "Karel"), person("Záruba", "Jiří"), person("Franěk", "Jan")],
      title: "Výzkum tepelného namáhání hornin",
      container: "Tunel",
      date: "2014",
      volume: "23",
      issue: "4",
      pages: "33–42",
      issn: "1211-0728",
    })
    expect(plain(article, NUMERIC_CS)).toBe(
      "SOSNA, Karel; ZÁRUBA, Jiří a FRANĚK, Jan. Výzkum tepelného namáhání hornin. Tunel. 2014, roč. 23, č. 4, s. 33–42. ISSN 1211-0728.",
    )
    expect(italics(article, NUMERIC_CS)).toEqual(["Tunel"])
  })

  it("formats an online journal article", () => {
    // MZK guide, "Článek v online časopise" (CHALUPA).
    const article = src({
      type: "article",
      authors: [person("Chalupa", "Radek"), person("Nesměrák", "Karel")],
      title: "Johann Wolfgang von Goethe a chemie",
      online: true,
      container: "Chemické listy",
      date: "2017",
      volume: "111",
      issue: "10",
      pages: "673-680",
      issn: "1213-7103",
      url: "http://www.chemicke-listy.cz/docs/full/2017_10_673-680.pdf",
      accessed: "2017-11-13",
    })
    expect(plain(article, NUMERIC_CS)).toBe(
      "CHALUPA, Radek a NESMĚRÁK, Karel. Johann Wolfgang von Goethe a chemie. Online. Chemické listy. 2017, roč. 111, č. 10, s. 673–680. ISSN 1213-7103. Dostupné z: http://www.chemicke-listy.cz/docs/full/2017_10_673-680.pdf. [cit. 2017-11-13].",
    )
  })

  it("formats a web page within a site, with and without the optional imprint", () => {
    // MZK guide, "Webová stránka v rámci webového sídla – příklad" (PEKAŘOVÁ), both variants.
    const page = src({
      type: "web",
      authors: [person("Pekařová", "Růžena")],
      title: "Živly – stínové divadlo",
      container: "Metodický portál RVP.CZ",
      place: "Praha",
      publisher: "Národní pedagogický institut České republiky",
      date: "7. 6. 2016",
      url: "https://clanky.rvp.cz/clanek/20811/ZIVLY-STINOVE-DIVADLO.html",
      accessed: "2023-11-10",
    })
    expect(page.online).toBe(true)
    expect(plain(page, NUMERIC_CS)).toBe(
      "PEKAŘOVÁ, Růžena. Živly – stínové divadlo. Online. Metodický portál RVP.CZ. Praha: Národní pedagogický institut České republiky, 7. 6. 2016. Dostupné z: https://clanky.rvp.cz/clanek/20811/ZIVLY-STINOVE-DIVADLO.html. [cit. 2023-11-10].",
    )
    expect(italics(page, NUMERIC_CS)).toEqual(["Živly – stínové divadlo"])
    expect(plain({ ...page, place: "", publisher: "", date: "" }, NUMERIC_CS)).toBe(
      "PEKAŘOVÁ, Růžena. Živly – stínové divadlo. Online. Metodický portál RVP.CZ. Dostupné z: https://clanky.rvp.cz/clanek/20811/ZIVLY-STINOVE-DIVADLO.html. [cit. 2023-11-10].",
    )
  })

  it("leaves out the site name when the author is the site", () => {
    const page = src({
      type: "web",
      authors: [org("Rada pro výzkum, vývoj a inovace [RVVI]")],
      title: "Ocenění",
      container: "rada pro výzkum, vývoj a inovace [rvvi]",
      date: "© 2015",
      url: "https://vyzkum.gov.cz/",
      accessed: "2023-10-30",
    })
    expect(plain(page, NUMERIC_CS)).toBe(
      "RADA PRO VÝZKUM, VÝVOJ A INOVACE [RVVI]. Ocenění. Online. © 2015. Dostupné z: https://vyzkum.gov.cz/. [cit. 2023-10-30].",
    )
  })

  it("formats an online bachelor's thesis", () => {
    // MZK guide, "Závěrečné práce – online - příklad" (KOUKOLOVÁ).
    const thesis = src({
      type: "thesis",
      authors: [person("Koukolová", "Lenka")],
      title: "Práce s pohybem v dramatické výchově",
      online: true,
      place: "Brno",
      university: "Janáčkova akademie múzických umění",
      faculty: "Divadelní fakulta",
      date: "2023",
      url: "https://is.jamu.cz/th/kl1kg/bakalarska_prace.pdf",
      accessed: "2023-11-10",
    })
    expect(plain(thesis, NUMERIC_CS)).toBe(
      "KOUKOLOVÁ, Lenka. Práce s pohybem v dramatické výchově. Online, bakalářská práce. Brno: Janáčkova akademie múzických umění, Divadelní fakulta, 2023. Dostupné z: https://is.jamu.cz/th/kl1kg/bakalarska_prace.pdf. [cit. 2023-11-10].",
    )
  })

  it("formats a printed dissertation, and adds a supervisor as a secondary creator", () => {
    // Výklad ČSN ISO 690:2022 (Citace.com, 2025), "Akademické práce" (DVOŘÁK):
    // https://www.citace.com/Vyklad-CSN-ISO-690-2022.pdf
    const thesis = src({
      type: "thesis",
      thesisKind: "doctoral",
      authors: [person("Dvořák", "Jan")],
      title: "Power line communication network layer protocol architecture and optimization",
      place: "Praha",
      university: "Czech Technical University in Prague",
      faculty: "Faculty of Electrical Engineering",
      date: "2014",
    })
    expect(plain(thesis, NUMERIC_CS)).toBe(
      "DVOŘÁK, Jan. Power line communication network layer protocol architecture and optimization. Disertační práce. Praha: Czech Technical University in Prague, Faculty of Electrical Engineering, 2014.",
    )
    // Secondary creators go after the title in natural order with their role (Výklad, "Tvůrce").
    expect(plain({ ...thesis, thesisKind: "bachelor", supervisor: { given: "Petr", family: "Svoboda" } }, NUMERIC_CS)).toContain(
      "Bakalářská práce. Petr SVOBODA (vedoucí práce). Praha:",
    )
  })

  it("formats a standard", () => {
    // MZK guide, "Tištěné normy - příklad".
    const standard = src({
      type: "standard",
      authors: [org("Úřad pro technickou normalizaci, metrologii a státní zkušebnictví (ÚNMZ)")],
      standardNumber: "ČSN ISO 690:2022",
      title: "Informace a dokumentace – Pravidla pro bibliografické odkazy a citace informačních zdrojů",
      place: "[Praha]",
      publisher: "Česká agentura pro standardizaci",
      date: "2022",
    })
    expect(plain(standard, NUMERIC_CS)).toBe(
      "ÚŘAD PRO TECHNICKOU NORMALIZACI, METROLOGII A STÁTNÍ ZKUŠEBNICTVÍ (ÚNMZ). ČSN ISO 690:2022, Informace a dokumentace – Pravidla pro bibliografické odkazy a citace informačních zdrojů. [Praha]: Česká agentura pro standardizaci, 2022.",
    )
  })

  it("adds 'Dostupné také z' for a printed source with a DOI", () => {
    const article = src({ type: "article", title: "T", container: "J", date: "2022", doi: "10.14712/23363398.2023.7" })
    expect(plain(article, NUMERIC_CS)).toBe("T. J. 2022. Dostupné také z: https://doi.org/10.14712/23363398.2023.7.")
  })
})

describe("ČSN ISO 690, name–date system", () => {
  // Výklad ČSN ISO 690:2022, "Systém autor-datum (harvardský systém)", pp. 27–28:
  // https://www.citace.com/Vyklad-CSN-ISO-690-2022.pdf
  it("moves the year after the creator", () => {
    const book = src({
      authors: [person("Zaplatílek", "Karel")],
      title: "MATLAB",
      subtitle: "začínáme se signály",
      place: "Brno",
      publisher: "Tribun EU",
      date: "2015",
      isbn: "978-80-263-0898-0",
    })
    expect(plain(book, NAME_DATE_CS)).toBe("ZAPLATÍLEK, Karel, 2015. MATLAB: začínáme se signály. Brno: Tribun EU. ISBN 978-80-263-0898-0.")
    expect(inTextNameDate(book, NAME_DATE_CS)).toBe("(Zaplatílek, 2015)")
    expect(inTextNameDate(book, NAME_DATE_CS, true)).toBe("Zaplatílek (2015)")
  })

  it("starts with the title when there is no creator", () => {
    const book = src({ authors: [], title: "Česko-anglický slovník pojišťovnictví", place: "Praha", publisher: "Grada", date: "2007", isbn: "978-80-247-1817-0" })
    expect(plain(book, NAME_DATE_CS)).toBe("Česko-anglický slovník pojišťovnictví, 2007. Praha: Grada. ISBN 978-80-247-1817-0.")
    expect(inTextNameDate(book, NAME_DATE_CS)).toBe("(Česko-anglický slovník pojišťovnictví, 2007)")
  })

  it("drops the year from an article's numbering", () => {
    const article = src({
      type: "article",
      authors: [person("Smolík", "Jan"), person("Fornůsek", "Tomáš"), person("Diviš", "Ivan")],
      title: "Průmyslová hybridní výroba a aditivní technologie",
      container: "MM Průmyslové spektrum",
      date: "2023",
      volume: "26",
      issue: "1-2",
      pages: "19-21",
      issn: "1212-2572",
    })
    expect(plain(article, NAME_DATE_CS)).toBe(
      "SMOLÍK, Jan; FORNŮSEK, Tomáš a DIVIŠ, Ivan, 2023. Průmyslová hybridní výroba a aditivní technologie. MM Průmyslové spektrum. Roč. 26, č. 1–2, s. 19–21. ISSN 1212-2572.",
    )
    expect(inTextNameDate(article, NAME_DATE_CS)).toBe("(Smolík et al., 2023)")
  })

  it("writes two authors with 'a' and organisations as typed", () => {
    const two = src({ authors: [person("Chen", "Yikai"), person("Wang", "Chao-Fu")], date: "2015" })
    expect(inTextNameDate(two, NAME_DATE_CS)).toBe("(Chen a Wang, 2015)")
    expect(inTextNameDate(two, { style: "iso-name-date", lang: "en" })).toBe("(Chen and Wang, 2015)")
    const corp = src({ authors: [org("Adobe Creative Team")], title: "Adobe Dreamweaver CS6", date: "2013" })
    expect(plain(corp, NAME_DATE_CS)).toMatch(/^ADOBE CREATIVE TEAM, 2013\. /)
    expect(inTextNameDate(corp, NAME_DATE_CS)).toBe("(Adobe Creative Team, 2013)")
  })

  it("marks a missing year", () => {
    expect(inTextNameDate(src({ authors: [person("Novák", "Jan")] }), NAME_DATE_CS)).toBe("(Novák, [bez data])")
  })
})

describe("APA 7", () => {
  it("abbreviates given names", () => {
    expect(initials("Jan Pavel")).toBe("J. P.")
    expect(initials("Jean-Paul")).toBe("J.-P.")
    expect(initials("Robert A.")).toBe("R. A.")
  })

  it("joins authors with '&' and handles 21+", () => {
    expect(apaCreators([person("Novák", "Jan")])).toBe("Novák, J.")
    expect(apaCreators([person("Novák", "Jan"), person("Svoboda", "Petr")])).toBe("Novák, J., & Svoboda, P.")
    const many = Array.from({ length: 22 }, (_, i) => person(`A${i + 1}`, "B"))
    expect(apaCreators(many)).toBe(`${many.slice(0, 19).map((p) => `${(p as { family: string }).family}, B.`).join(", ")}, . . . A22, B.`)
  })

  // APA Style, "Journal article references" and "Book references":
  // https://apastyle.apa.org/style-grammar-guidelines/references/examples/journal-article-references
  // https://apastyle.apa.org/style-grammar-guidelines/references/examples/book-references
  it("formats a journal article with an italic volume", () => {
    const article = src({
      type: "article",
      authors: [person("Grady", "Jessica Schleider"), person("Her", "Malia"), person("Moreno", "Geena"), person("Perez", "Catherine"), person("Yelinek", "Jillian")],
      title: "Emotions in storybooks: A comparison of storybooks that represent ethnic and racial groups in the United States",
      container: "Psychology of Popular Media Culture",
      date: "2019",
      volume: "8",
      issue: "3",
      pages: "207-217",
      doi: "https://doi.org/10.1037/ppm0000185",
    })
    expect(plain(article, APA)).toBe(
      "Grady, J. S., Her, M., Moreno, G., Perez, C., & Yelinek, J. (2019). Emotions in storybooks: A comparison of storybooks that represent ethnic and racial groups in the United States. Psychology of Popular Media Culture, 8(3), 207–217. https://doi.org/10.1037/ppm0000185",
    )
    expect(italics(article, APA)).toEqual(["Psychology of Popular Media Culture", "8"])
    expect(inTextNameDate(article, APA)).toBe("(Grady et al., 2019)")
  })

  it("formats a book with an edition", () => {
    const book = src({ authors: [person("Jackson", "Lisa M.")], title: "The psychology of prejudice", subtitle: "From attitudes to social action", edition: "2", publisher: "American Psychological Association", date: "2019", doi: "10.1037/0000168-000" })
    expect(plain(book, APA)).toBe(
      "Jackson, L. M. (2019). The psychology of prejudice: From attitudes to social action (2nd ed.). American Psychological Association. https://doi.org/10.1037/0000168-000",
    )
  })

  it("formats a chapter in an edited book", () => {
    // https://apastyle.apa.org/style-grammar-guidelines/references/examples/edited-book-chapter-references
    const chapter = src({
      type: "chapter",
      authors: [person("Dillard", "James Price")],
      title: "Persuasion",
      editors: [person("Berger", "Charles R."), person("Roloff", "Michael E."), person("Roskos-Ewoldsen", "David R.")],
      container: "The handbook of communication science",
      edition: "2",
      pages: "203-218",
      publisher: "Sage",
      date: "2020",
    })
    expect(plain(chapter, APA)).toBe(
      "Dillard, J. P. (2020). Persuasion. In C. R. Berger, M. E. Roloff, & D. R. Roskos-Ewoldsen (Eds.), The handbook of communication science (2nd ed., pp. 203–218). Sage.",
    )
    expect(inTextNameDate(chapter, APA)).toBe("(Dillard, 2020)")
    expect(inTextNameDate({ ...chapter, authors: [person("A", "B"), person("C", "D")] }, APA)).toBe("(A & C, 2020)")
  })

  it("formats a web page with a full date", () => {
    const page = src({ type: "web", authors: [person("Novák", "Jan")], title: "Jak psát", container: "Blog", date: "7. 6. 2016", url: "https://example.cz/a" })
    expect(plain(page, APA)).toBe("Novák, J. (2016, June 7). Jak psát. Blog. https://example.cz/a")
  })

  it("formats a thesis from a repository", () => {
    const thesis = src({ type: "thesis", authors: [person("Novák", "Jan")], title: "Katalýza", university: "University of Chemistry and Technology, Prague", date: "2025", online: true, url: "https://example.cz/th" })
    expect(plain(thesis, APA)).toBe("Novák, J. (2025). Katalýza [Bachelor's thesis, University of Chemistry and Technology, Prague]. https://example.cz/th")
  })
})

describe("helpers", () => {
  it("normalises DOIs", () => {
    expect(normalizeDoi("https://doi.org/10.1037/ppm0000185")).toBe("10.1037/ppm0000185")
    expect(normalizeDoi("doi: 10.1037/ppm0000185")).toBe("10.1037/ppm0000185")
    expect(normalizeDoi("hello")).toBe("")
  })

  it("dashes page ranges", () => {
    expect(pageRange("113 - 131")).toBe("113–131")
  })

  it("renders italics as HTML and escapes the rest", () => {
    expect(toHtml([{ text: "A & B. " }, { text: "<Title>", italic: true }])).toBe("A &amp; B. <i>&lt;Title&gt;</i>")
  })

  it("lists what's missing", () => {
    expect(missingFields(src({ type: "web" }))).toEqual(["title", "URL or DOI", "access date"])
  })

  it("orders the list alphabetically (Czech) for name–date, as added for numeric", () => {
    const list = [
      { id: "1", source: src({ authors: [person("Chalupa", "R.")], title: "X", date: "2020" }) },
      { id: "2", source: src({ authors: [person("Hrubý", "J.")], title: "Y", date: "2020" }) },
      { id: "3", source: src({ authors: [person("Adam", "K.")], title: "Z", date: "2020" }) },
    ]
    expect(orderReferences(list, NAME_DATE_CS).map((r) => r.item.id)).toEqual(["3", "2", "1"])
    expect(orderReferences(list, NUMERIC_CS).map((r) => r.item.id)).toEqual(["1", "2", "3"])
  })

  it("reads saved references defensively", () => {
    expect(parseSaved("nope")).toEqual([])
    expect(parseSaved(JSON.stringify([{ id: "a", source: { type: "book", title: "T", authors: [{ family: "N", given: "J" }] } }, { id: 1 }]))).toEqual([
      { id: "a", source: { ...emptySource("book"), title: "T", authors: [person("N", "J")] } },
    ])
  })
})

describe("sourceFromCsl", () => {
  it("maps a Crossref journal article", () => {
    const csl = {
      type: "article-journal",
      title: "Emotions in storybooks",
      author: [{ family: "Grady", given: "Jessica Schleider" }, { literal: "Some Consortium" }],
      "container-title": "Psychology of Popular Media Culture",
      volume: "8",
      issue: 3,
      page: "207-217",
      issued: { "date-parts": [[2019, 7]] },
      DOI: "10.1037/ppm0000185",
      URL: "http://dx.doi.org/10.1037/ppm0000185",
      ISSN: ["2160-4134", "2160-4142"],
      publisher: "American Psychological Association (APA)",
    }
    const out = sourceFromCsl(csl, { ...emptySource("book"), accessed: "2026-12-14" })!
    expect(out.type).toBe("article")
    expect(out.authors).toEqual([person("Grady", "Jessica Schleider"), org("Some Consortium")])
    expect(out.container).toBe("Psychology of Popular Media Culture")
    expect([out.volume, out.issue, out.pages, out.date, out.issn]).toEqual(["8", "3", "207–217", "2019", "2160-4134"])
    expect(out.doi).toBe("10.1037/ppm0000185")
    expect(out.online).toBe(true)
    expect(out.accessed).toBe("2026-12-14")
  })

  it("maps a book chapter with editors and strips markup", () => {
    const out = sourceFromCsl(
      { type: "chapter", title: "On <i>E. coli</i>", editor: [{ family: "Smith", given: "A." }], "container-title": ["Microbes"], ISBN: ["978-1"], issued: { "date-parts": [["2020"]] } },
      emptySource(),
    )!
    expect(out.type).toBe("chapter")
    expect(out.title).toBe("On E. coli")
    expect(out.editors).toEqual([person("Smith", "A.")])
    expect(out.isbn).toBe("978-1")
    expect(out.date).toBe("2020")
  })

  it("rejects non-CSL", () => {
    expect(sourceFromCsl("<html>", emptySource())).toBeNull()
    expect(sourceFromCsl({ status: "error" }, emptySource())).toBeNull()
  })
})
