import type { ReactNode } from "react"
import { Markdown } from "@/lib/markdown"
import { cn } from "@/lib/utils"
import { contactHref } from "../lib/contacts"
import { formatPeriod, type Cv, type Education, type Experience } from "../schema"

/**
 * The résumé itself: the public /cv page and the editor's live preview render
 * the same markup, so what the owner sees while typing is what visitors (and
 * the printed PDF, see print.css) get.
 */
export function CvSheet({ cv, actions, className }: { cv: Cv; actions?: ReactNode; className?: string }) {
  const profile = cv.profile ?? { fullName: "", headline: "", summary: "", location: "", contacts: [] }
  const skillGroups = groupSkills(cv.skills)

  return (
    // One shrinkable column, and long strings (an email, a profile URL, a long
    // name) may break anywhere: otherwise one of them widens the nested grids and
    // the sheet's text runs past the card's edge on a 360 px phone.
    <article
      className={cn(
        "cv-sheet glass mx-auto grid w-full max-w-3xl grid-cols-1 gap-7 rounded-xl p-5 wrap-anywhere [--glass-shadow:var(--shadow-glass-lg)] sm:p-8 md:p-10",
        className,
      )}
    >
      <header className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1.5">
            <h1 className="font-display text-3xl leading-tight font-bold tracking-[-0.03em] md:text-4xl print:text-[22pt]">
              {profile.fullName || "Curriculum vitae"}
            </h1>
            {profile.headline && <p className="text-base text-pretty text-muted-foreground">{profile.headline}</p>}
          </div>
          {actions}
        </div>
        {(profile.location || profile.contacts.length > 0) && (
          // Every item is one 44 px row on a phone (links need that height to tap),
          // centred, so plain text and links line up instead of sitting on different baselines.
          <ul className="text-meta flex flex-wrap items-center gap-x-4 gap-y-0 text-muted-foreground sm:gap-y-1">
            {profile.location && <li className="flex min-h-11 items-center sm:min-h-0 print:min-h-0">{profile.location}</li>}
            {profile.contacts.map((c, i) => {
              const href = contactHref(c.url)
              return (
                <li key={`${c.label}-${c.value}-${i}`} className="flex min-h-11 items-center sm:min-h-0 print:min-h-0">
                  {c.label && <span className="sr-only">{c.label}: </span>}
                  {href ? (
                    <a href={href} className="inline-flex min-h-11 items-center text-foreground underline-offset-4 hover:text-text-accent hover:underline sm:min-h-0 print:min-h-0">
                      {c.value}
                    </a>
                  ) : (
                    <span className="text-foreground">{c.value}</span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {profile.summary && (
          <p className="max-w-prose text-[15px] leading-7 text-pretty print:text-[10pt] print:leading-normal">
            {profile.summary}
          </p>
        )}
      </header>

      {cv.experience.length > 0 && (
        <Section title="Experience">
          {cv.experience.map((e) => (
            <Entry key={e.id} item={e} title={e.role} subtitle={e.organization} />
          ))}
        </Section>
      )}

      {cv.education.length > 0 && (
        <Section title="Education">
          {cv.education.map((e) => (
            <Entry key={e.id} item={e} title={e.degree || e.institution} subtitle={e.degree ? e.institution : ""} />
          ))}
        </Section>
      )}

      {(skillGroups.length > 0 || cv.languages.length > 0) && (
        <div className="grid gap-7 sm:grid-cols-2 print:grid-cols-2">
          {skillGroups.length > 0 && (
            <Section title="Skills" flat>
              <dl className="grid gap-2">
                {skillGroups.map(([group, names]) => (
                  <div key={group} className="cv-entry grid gap-0.5">
                    {group && <dt className="text-small text-muted-foreground">{group}</dt>}
                    <dd className="text-body">{names.join(" · ")}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}
          {cv.languages.length > 0 && (
            <Section title="Languages" flat>
              <ul className="grid gap-1.5">
                {cv.languages.map((l) => (
                  <li
                    key={l.id}
                    className="cv-entry flex items-baseline justify-between gap-3 border-b border-hairline pb-1.5 last:border-0"
                  >
                    <span className="text-body-strong">{l.name}</span>
                    {l.level && <span className="text-meta text-muted-foreground">{l.level}</span>}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
    </article>
  )
}

function Section({ title, children, flat }: { title: string; children: ReactNode; flat?: boolean }) {
  const id = `cv-${title.toLowerCase()}`
  return (
    <section aria-labelledby={id} className="grid content-start gap-3">
      <h2 id={id} className="cv-section-head text-eyebrow flex items-center gap-3 text-text-accent">
        {title}
        <span aria-hidden className="h-px flex-1 bg-hairline" />
      </h2>
      {flat ? children : <ol className="grid gap-5">{children}</ol>}
    </section>
  )
}

function Entry({ item, title, subtitle }: { item: Experience | Education; title: string; subtitle: string }) {
  const period = formatPeriod(item.startOn, item.endOn)
  const current = Boolean(item.startOn && !item.endOn)
  return (
    <li className="cv-entry grid gap-1 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-4 print:grid-cols-[36mm_minmax(0,1fr)]">
      <p className="text-meta flex items-start gap-1.5 text-muted-foreground tabular-nums sm:pt-0.5">
        {current && (
          // The accent marks "now": this role is ongoing.
          <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary print:hidden" />
        )}
        {period}
      </p>
      <div className="grid gap-1">
        <h3 className="text-body-strong text-[15px] print:text-[10.5pt]">
          {title}
          {subtitle && <span className="font-medium text-muted-foreground"> · {subtitle}</span>}
        </h3>
        {item.location && <p className="text-caption text-muted-foreground">{item.location}</p>}
        {item.description && (
          <Markdown
            source={item.description}
            className="text-meta text-pretty [&_li]:leading-6 [&_p]:leading-6 [&_ul]:my-1.5 print:[&_li]:leading-snug print:[&_p]:leading-snug"
          />
        )}
      </div>
    </li>
  )
}

function groupSkills(skills: Cv["skills"]): [string, string[]][] {
  const groups = new Map<string, string[]>()
  for (const s of skills) {
    const key = s.category.trim()
    groups.set(key, [...(groups.get(key) ?? []), s.name])
  }
  return [...groups]
}
