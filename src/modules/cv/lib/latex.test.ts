import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { classifySection, parseDateRange, parseLatexResume, splitList, type ParsedEntry } from "./latex"
import { collectMacros, expandMacros, parseLatex, plain, renderInline } from "./latex-nodes"

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url)), "utf8")
type FieldsOf<K extends ParsedEntry["kind"]> = Extract<ParsedEntry, { kind: K }>["fields"]
const of = <K extends ParsedEntry["kind"]>(entries: ParsedEntry[], kind: K) =>
  entries.filter((e) => e.kind === kind).map((e) => e.fields as FieldsOf<K>)

/** No LaTeX left in any text: no commands, braces or math dollars. */
function expectNoLatex(value: unknown) {
  const strings: string[] = []
  JSON.stringify(value, (_, v: unknown) => {
    if (typeof v === "string") strings.push(v)
    return v
  })
  for (const s of strings) expect(s).not.toMatch(/\\[A-Za-z]|[{}$]/)
}

describe("the owner's résumé (Jake's template, main.tex)", () => {
  const cv = parseLatexResume(fixture("jake-anuar.tex"))

  it("reads the header: name, location and the four contacts", () => {
    expect(cv.profile.fullName).toBe("Anuar Kairulla")
    expect(cv.profile.location).toBe("Prague, Czech Republic")
    expect(cv.profile.headline).toBe("")
    expect(cv.profile.contacts).toEqual([
      { label: "Phone", value: "+420 705 974 542", url: "tel:+420705974542" },
      { label: "Email", value: "anuarkairulla@gmail.com", url: "mailto:anuarkairulla@gmail.com" },
      { label: "LinkedIn", value: "LinkedIn", url: "https://linkedin.com/in/anuar-kairulla-4290a6257" },
      { label: "GitHub", value: "GitHub", url: "https://github.com/NnnotAnwar" },
    ])
  })

  it("groups the skills under their bold labels", () => {
    expect(of(cv.entries, "skills")).toEqual([
      ...["JavaScript (ES6+)", "TypeScript", "Python", "SQL", "HTML5", "CSS3"].map((name) => ({ name, category: "Languages" })),
      ...["React.js", "Tailwind CSS", "Vite", "Supabase", "Vercel", "PostgreSQL", "Git"].map((name) => ({ name, category: "Technologies" })),
      { name: "Scrum", category: "Methodologies" },
      { name: "Kanban", category: "Methodologies" },
    ])
  })

  it("reads the job with dates top right and the place bottom right", () => {
    const [job, project] = of(cv.entries, "experience")
    expect(job).toMatchObject({
      role: "Junior Web Developer",
      organization: "Cloudmaker LLP",
      location: "Kazakhstan",
      startOn: "2021-10",
      endOn: "2022-03",
    })
    expect(job!.description.split("\n")).toHaveLength(4)
    expect(job!.description).toMatch(/^- Developed and maintained responsive front-end components using vanilla JavaScript/)
    expect(job!.description).toContain("- Participated in daily stand-ups and sprint planning sessions following the Scrum methodology.")
    // Projects go to Experience, with the stack as the first line and a note saying where it came from.
    expect(project).toMatchObject({ role: "Planuj Smeny (Shift Planner)", organization: "", startOn: "2025-01", endOn: "" })
    expect(project!.description.split("\n")[0]).toBe("Stack: React, Vite, Tailwind CSS, Supabase, Vercel")
    expect(project!.description.split("\n")).toHaveLength(5)
    expect(cv.entries.find((e) => e.kind === "experience" && e.section === "Projects")!.notes).toEqual([
      "From “Projects”.",
      "Only the year is given, so the month is set to January.",
    ])
  })

  it("reads both schools, with the place top right and the dates bottom right", () => {
    expect(of(cv.entries, "education")).toEqual([
      {
        institution: "University of Chemistry and Technology (VŠCHT)",
        degree: "B.Sc. in Economics and Management",
        location: "Prague, Czech Republic",
        startOn: "2023-09",
        endOn: "2026-06",
        description: "- **Relevant Coursework:** Statistics, Microeconomics, Management Fundamentals.",
      },
      {
        institution: "College of Information Technology",
        degree: "Associate Degree in Software Development",
        location: "Kazakhstan",
        startOn: "",
        endOn: "2022-01",
        description: "- Focused on core programming principles, database management, and system administration.",
      },
    ])
  })

  it("splits the one-line language list at its bold labels", () => {
    expect(of(cv.entries, "languages")).toEqual([
      { name: "Russian", level: "Native" },
      { name: "Kazakh", level: "Native/Bilingual" },
      { name: "English", level: "Upper-Intermediate (B2)" },
      { name: "Czech", level: "Upper-Intermediate (B2)" },
    ])
  })

  it("has nothing to warn about and no LaTeX left in it", () => {
    expect(cv.warnings).toEqual([])
    expectNoLatex(cv)
  })
})

describe("moderncv", () => {
  const cv = parseLatexResume(String.raw`
\documentclass[11pt,a4paper,sans]{moderncv}
\moderncvstyle{classic}
\moderncvcolor{blue}
\name{Jana}{Nov\'{a}kov\'a}
\title{Data analyst}
\address{Vinohradsk\'a 12}{120 00 Praha}{Czech Republic}
\phone[mobile]{+420~123~456~789}
\email{jana@example.com}
\homepage{jana.example.com}
\social[linkedin]{jana-novakova}
\social[github]{jnovak}
\begin{document}
\makecvtitle
\section{Summary}
\cvitem{}{Analyst who likes clean data \& clear charts --- and a good \textit{\v{c}aj}.}
\section{Experience}
\cventry{2019--2022}{Analyst}{\v{S}koda Auto a.s.}{Mlad\'a Boleslav}{}{Built dashboards in \LaTeX{} and Power BI.
\begin{itemize}
\item Cut reporting time by 50\%
\item Owned the \texttt{sales\_daily} pipeline
\end{itemize}}
\cventry{since 03/2022}{Senior analyst}{Rohlik.cz}{Prague}{}{}
\section{Education}
\cventry{2014--2019}{Ing.\ in Statistics}{Prague University of Economics and Business}{Prague}{\textit{GPA 1.4}}{Thesis on forecasting.}
\section{Computer skills}
\cvdoubleitem{Languages}{Python, R, SQL}{Tools}{Excel; Power BI; Git}
\section{Languages}
\cvitemwithcomment{Czech}{Native}{}
\cvlanguage{English}{C1}{Cambridge CAE}
\section{Interests}
\cvitem{Sport}{Climbing}
\end{document}`)

  it("reads the profile from the preamble", () => {
    expect(cv.profile).toEqual({
      fullName: "Jana Nováková",
      headline: "Data analyst",
      location: "Vinohradská 12, 120 00 Praha, Czech Republic",
      summary: "Analyst who likes clean data & clear charts — and a good čaj.",
      contacts: [
        { label: "Phone", value: "+420 123 456 789", url: "tel:+420123456789" },
        { label: "Email", value: "jana@example.com", url: "mailto:jana@example.com" },
        { label: "Website", value: "jana.example.com", url: "https://jana.example.com" },
        { label: "LinkedIn", value: "jana-novakova", url: "https://www.linkedin.com/in/jana-novakova" },
        { label: "GitHub", value: "jnovak", url: "https://github.com/jnovak" },
      ],
    })
  })

  it("reads \\cventry with dates first and the bullets in the last argument", () => {
    expect(of(cv.entries, "experience")).toEqual([
      {
        role: "Analyst",
        organization: "Škoda Auto a.s.",
        location: "Mladá Boleslav",
        startOn: "2019-01",
        endOn: "2022-01",
        description: "Built dashboards in LaTeX and Power BI.\n- Cut reporting time by 50%\n- Owned the sales\\_daily pipeline",
      },
      { role: "Senior analyst", organization: "Rohlik.cz", location: "Prague", startOn: "2022-03", endOn: "", description: "" },
    ])
    expect(of(cv.entries, "education")).toEqual([
      {
        institution: "Prague University of Economics and Business",
        degree: "Ing. in Statistics",
        location: "Prague",
        startOn: "2014-01",
        endOn: "2019-01",
        description: "*GPA 1.4*\nThesis on forecasting.",
      },
    ])
  })

  it("reads \\cvdoubleitem skills and \\cvlanguage levels, and says what it left out", () => {
    expect(of(cv.entries, "skills")).toEqual([
      { name: "Python", category: "Languages" },
      { name: "R", category: "Languages" },
      { name: "SQL", category: "Languages" },
      { name: "Excel", category: "Tools" },
      { name: "Power BI", category: "Tools" },
      { name: "Git", category: "Tools" },
    ])
    expect(of(cv.entries, "languages")).toEqual([
      { name: "Czech", level: "Native" },
      { name: "English", level: "C1 (Cambridge CAE)" },
    ])
    expect(cv.warnings).toEqual(["“Interests” has no matching CV section, so it was left out."])
  })
})

describe("Awesome-CV", () => {
  const cv = parseLatexResume(String.raw`
\documentclass[11pt, a4paper]{awesome-cv}
\name{Petr}{Svoboda}
\position{Software Engineer{\enskip\cdotp\enskip}Mentor}
\address{Brno, Czech Republic}
\mobile{(+420) 777-888-999}
\email{petr@example.com}
\github{psvoboda}
\linkedin{psvoboda}
\begin{document}
\makecvheader
\cvsection{Work Experience}
\begin{cventries}
  \cventry
    {Backend Engineer} % Job title
    {Kiwi.com} % Organization
    {Brno, Czech Republic} % Location
    {Jan. 2020 - Present} % Date(s)
    {
      \begin{cvitems}
        \item {Moved search to Rust, p99 latency down 40\%.}
        \item {Mentored three juniors.}
      \end{cvitems}
    }
\end{cventries}
\cvsection{Skills}
\begin{cvskills}
  \cvskill{Languages}{Rust, Go, Python}
  \cvskill{DevOps}{Docker, Kubernetes}
\end{cvskills}
\end{document}`)

  it("reads the header commands and the five-argument \\cventry", () => {
    expect(cv.profile.fullName).toBe("Petr Svoboda")
    expect(cv.profile.headline).toBe("Software Engineer · Mentor")
    expect(cv.profile.location).toBe("Brno, Czech Republic")
    expect(cv.profile.contacts.map((c) => c.label)).toEqual(["Phone", "Email", "GitHub", "LinkedIn"])
    expect(of(cv.entries, "experience")).toEqual([
      {
        role: "Backend Engineer",
        organization: "Kiwi.com",
        location: "Brno, Czech Republic",
        startOn: "2020-01",
        endOn: "",
        description: "- Moved search to Rust, p99 latency down 40%.\n- Mentored three juniors.",
      },
    ])
    expect(of(cv.entries, "skills").map((s) => `${s.category}: ${s.name}`)).toEqual([
      "Languages: Rust",
      "Languages: Go",
      "Languages: Python",
      "DevOps: Docker",
      "DevOps: Kubernetes",
    ])
  })
})

describe("Jake's original order and plain article files", () => {
  it("swaps a date range that runs backwards and says so on the entry", () => {
    const cv = parseLatexResume(String.raw`
\begin{document}
\section{Experience}
\resumeSubheading{Acme s.r.o.}{Mar 2023 -- Jun 2021}{Frontend developer}{Prague}
\section{Education}
\resumeSubheading{Charles University}{Prague}{Bachelor of Science}{2022 -- 2019}
\end{document}`)
    const [job] = cv.entries.filter((e) => e.kind === "experience")
    expect(job!.fields).toMatchObject({ startOn: "2021-06", endOn: "2023-03" })
    expect(job!.notes).toContain("The dates “Mar 2023 – Jun 2021” run backwards, so they were swapped; check them in the editor.")
    const [school] = cv.entries.filter((e) => e.kind === "education")
    expect(school!.fields).toMatchObject({ startOn: "2019-01", endOn: "2022-01" })
    expect(school!.notes.some((n) => n.includes("run backwards"))).toBe(true)
  })

  it("puts the role first when the bold line reads like a job title", () => {
    const cv = parseLatexResume(String.raw`
\newcommand{\resumeSubheading}[4]{\item\textbf{#1} & #2 \\ \textit{#3} & #4}
\begin{document}
\section{Experience}
\resumeSubheading{Undergraduate Research Assistant}{June 2020 -- Present}{Texas A\&M University}{College Station, TX}
\end{document}`)
    expect(of(cv.entries, "experience")[0]).toMatchObject({
      role: "Undergraduate Research Assistant",
      organization: "Texas A&M University",
      location: "College Station, TX",
      startOn: "2020-06",
      endOn: "",
    })
  })

  it("expands the file's own macros, so a renamed template still reads", () => {
    const cv = parseLatexResume(String.raw`
\newcommand{\job}[3]{\item \textbf{#1}, #2 \hfill #3}
\newcommand{\point}[1]{\item #1}
\begin{document}
{\LARGE Eva Dvořáková}\\ eva@example.com $\cdot$ +420 601 222 333 $\cdot$ Ostrava, Czechia
\section*{Skills}
\begin{itemize}
\point{\textbf{Frontend}: React, Vue}
\point{Figma, Photoshop}
\end{itemize}
\section*{Hobbies}
Chess.
\end{document}`)
    expect(cv.profile).toMatchObject({ fullName: "Eva Dvořáková", location: "Ostrava, Czechia" })
    expect(cv.profile.contacts.map((c) => c.url)).toEqual(["mailto:eva@example.com", "tel:+420601222333"])
    expect(of(cv.entries, "skills")).toEqual([
      { name: "React", category: "Frontend" },
      { name: "Vue", category: "Frontend" },
      { name: "Figma", category: "" },
      { name: "Photoshop", category: "" },
    ])
    expect(cv.warnings).toEqual(["“Hobbies” has no matching CV section, so it was left out."])
  })

  it("turns unknown commands into their text, never raw LaTeX", () => {
    const cv = parseLatexResume(String.raw`
\begin{document}
\section{Summary}
I \mysterymacro build \fancything{shiny} things\footnote{mostly} with \customthing[opt]{care}.
\section{Experience}
\resumeSubheading{Acme s.r.o.}{Prague}{Developer \faStar}{2020 -- 2021}
\resumeItemListStart
\resumeItem{Wrote \href{https://example.com/a_b}{\underline{docs}} and \url{https://x.dev}}
\resumeItemListEnd
\end{document}`)
    expect(cv.profile.summary).toBe("I build shiny things (mostly) with care.")
    const [job] = of(cv.entries, "experience")
    expect(job).toMatchObject({ role: "Developer", organization: "Acme s.r.o.", startOn: "2020-01", endOn: "2021-01" })
    expect(job!.description).toBe("- Wrote [docs](https://example.com/a_b) and <https://x.dev>")
    expectNoLatex(cv)
  })

  it("says so when the text isn't a résumé", () => {
    expect(parseLatexResume("Hello world").warnings).toEqual(["Nothing in this text looks like a résumé: no name, no sections with entries."])
    expect(parseLatexResume("").entries).toEqual([])
  })

  it.each([
    ["stray braces", "{".repeat(20_000)],
    ["nested groups", `\\begin{document}${"{".repeat(5000)}x${"}".repeat(5000)}\\end{document}`],
    ["nested lists", `\\begin{document}\\section{Experience}${"\\begin{itemize}\\item ".repeat(3000)}\\end{document}`],
  ])("doesn't throw on absurd nesting (%s)", (_, source) => {
    const cv = parseLatexResume(source)
    expect(cv.entries).toEqual([])
    expect(cv.warnings).toEqual([expect.stringContaining("nest far too deep")])
  })
})

describe("pieces", () => {
  it.each([
    ["Oct 2021 -- Mar 2022", { startOn: "2021-10", endOn: "2022-03", yearOnly: false }],
    ["Oct 2021 – Mar 2022", { startOn: "2021-10", endOn: "2022-03", yearOnly: false }],
    ["Sep 2023 – Jun 2026 (Expected)", { startOn: "2023-09", endOn: "2026-06", yearOnly: false }],
    ["Sept. 2019 to present", { startOn: "2019-09", endOn: "", yearOnly: false }],
    ["2025 – Present", { startOn: "2025-01", endOn: "", yearOnly: true }],
    ["2019-2021", { startOn: "2019-01", endOn: "2021-01", yearOnly: true }],
    ["03/2020 - 12/2021", { startOn: "2020-03", endOn: "2021-12", yearOnly: false }],
    ["2020-09 – 2021-06", { startOn: "2020-09", endOn: "2021-06", yearOnly: false }],
    ["Graduated 2022", { startOn: "", endOn: "2022-01", yearOnly: true }],
    ["May 2024", { startOn: "", endOn: "2024-05", yearOnly: false }],
    ["Since March 2022", { startOn: "2022-03", endOn: "", yearOnly: false }],
  ])("reads the dates %s", (input, expected) => {
    expect(parseDateRange(input)).toEqual(expected)
  })

  it.each(["Summer 2020", "Prague, Czech Republic", "Kazakhstan", ""])("doesn't take %j for dates", (input) => {
    expect(parseDateRange(input)).toBeNull()
  })

  it("decodes accents, escapes and ligatures", () => {
    const quotes = "\x60\x60ok''" // two backticks open a TeX quote
    const text = String.raw`Pra\v{z}sk\'y hrad, \v Cesk\'e Bud\v{e}jovice, M\"{u}nchen, \c{c}a, \aa{}se, Stra\ss e --- 5\,\% \& \#1 ` + quotes + String.raw` \ldots`
    expect(plain(parseLatex(text))).toBe("Pražský hrad, České Budějovice, München, ça, åse, Straße — 5 % & #1 “ok” …")
  })

  it("keeps bold, italics and links as Markdown only when asked", () => {
    const nodes = parseLatex(String.raw`\textbf{Bold} and \emph{it} with a\_b and \href{https://a.b}{link}`)
    expect(plain(nodes)).toBe("Bold and it with a_b and link")
    expect(renderInline(nodes, { markdown: true })).toBe("**Bold** and *it* with a\\_b and [link](https://a.b)")
  })

  it("expands macros with optional arguments and leaves the résumé ones for reading", () => {
    const { macros, rest } = collectMacros(String.raw`\newcommand{\hi}[2][Hello]{#1, #2!}\newcommand{\resumeItem}[1]{\item #1}\hi{Ann} \hi[Bye]{Bob} \resumeItem{x}`)
    expect(expandMacros(rest, macros)).toBe(String.raw`Hello, Ann! Bye, Bob! \resumeItem{x}`)
  })

  it("splits lists at separators outside brackets", () => {
    expect(splitList("JavaScript (ES6+, ESNext), TypeScript; SQL · Git | Docker.")).toEqual([
      "JavaScript (ES6+, ESNext)",
      "TypeScript",
      "SQL",
      "Git",
      "Docker",
    ])
  })

  it.each([
    ["Experience", "experience"],
    ["Work History", "experience"],
    ["Projects", "projects"],
    ["Education", "education"],
    ["Technical Skills", "skills"],
    ["Programming Languages", "skills"],
    ["Languages", "languages"],
    ["Profile", "summary"],
    ["Awards", "other"],
  ])("files the section %s under %s", (title, kind) => {
    expect(classifySection(title)).toBe(kind)
  })
})
