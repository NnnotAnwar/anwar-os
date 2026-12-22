"use client"

import { useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Field, fieldClass } from "@/components/editor-fields"
import { ArrowLeft, Camera, Plus, Trash2, X } from "@/components/icons"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { daysInMonth, isValidBirthday, monthNames } from "../lib/birthdays"
import { cadenceLabel, cadencePresets } from "../lib/cadence"
import { contactKindLabels, contactPlaceholders } from "../lib/reach"
import { contactKinds, MAX_CONTACTS, MAX_TAG_LENGTH, MAX_TAGS, SUGGESTED_TAGS, type ContactKind, type PersonDetail } from "../schema"
import { createPerson, updatePerson } from "../server-actions"
import { Avatar } from "./bits"
import { uploadPhoto } from "./upload-photo"

const selectClass =
  "text-body h-11 w-full min-w-0 rounded-lg border border-field-border bg-field px-2.5 outline-none focus-visible:border-accent-500 focus-visible:ring-3 focus-visible:ring-accent-500/20 max-md:text-base md:h-9"

type ContactRow = { key: number; kind: ContactKind; value: string; label: string }

const chip = (on: boolean) =>
  cn(
    "text-small h-11 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
    on ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
  )

/** New person, or edit one (`person`). Saves on submit, then shows the person. */
export function PersonForm({ person, knownTags, today }: { person: PersonDetail | null; knownTags: string[]; today: string }) {
  const router = useRouter()
  const [name, setName] = useState(person?.name ?? "")
  const [photoFileId, setPhotoFileId] = useState<string | null>(person?.photoFileId ?? null)
  const [uploading, setUploading] = useState(false)
  const [tags, setTags] = useState<string[]>(person?.tags ?? [])
  const [tagDraft, setTagDraft] = useState("")
  const [day, setDay] = useState(person?.birthday ? String(person.birthday.day) : "")
  const [month, setMonth] = useState(person?.birthday ? String(person.birthday.month) : "")
  const [year, setYear] = useState(person?.birthday?.year ? String(person.birthday.year) : "")
  // Row keys: the saved rows take 0…n-1, added ones count on from there.
  const nextKey = useRef(person?.contacts.length ?? 0)
  const [contacts, setContacts] = useState<ContactRow[]>(() =>
    (person?.contacts ?? []).map((c, key) => ({ key, kind: c.kind, value: c.value, label: c.label })),
  )
  const [every, setEvery] = useState<number | null>(person?.contactEveryDays ?? null)
  const [lastTalkedOn, setLastTalkedOn] = useState("")
  const [notes, setNotes] = useState(person?.notes ?? "")
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [pending, start] = useTransition()
  const photoInput = useRef<HTMLInputElement>(null)
  const back = person ? `/app/people/${person.id}` : "/app/people"

  const suggestions = [...new Set([...knownTags, ...SUGGESTED_TAGS])].filter((t) => !tags.includes(t)).slice(0, 8)

  function addTag(raw: string) {
    const tag = raw.trim().toLowerCase().replace(/,+$/, "")
    if (!tag) return
    if (tag.length > MAX_TAG_LENGTH) return setError({ field: "tags", message: `Keep tags under ${MAX_TAG_LENGTH} characters.` })
    if (tags.length >= MAX_TAGS && !tags.includes(tag)) return setError({ field: "tags", message: `Up to ${MAX_TAGS} tags.` })
    if (!tags.includes(tag)) setTags([...tags, tag])
    setTagDraft("")
    if (error?.field === "tags") setError(null)
  }

  function onTagKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault()
      addTag(tagDraft)
    } else if (e.key === "Backspace" && !tagDraft && tags.length) {
      setTags(tags.slice(0, -1))
    }
  }

  async function pickPhoto(file: File) {
    setUploading(true)
    setError(null)
    try {
      const uploaded = await uploadPhoto(file)
      setPhotoFileId(uploaded.id)
    } catch (e) {
      setError({ field: "photo", message: e instanceof Error ? e.message : "The photo wasn't uploaded. Try again." })
    } finally {
      setUploading(false)
    }
  }

  function setContact(key: number, patch: Partial<ContactRow>) {
    setContacts((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
    if (error?.field === "contacts") setError(null)
  }

  function birthday() {
    if (!day && !month && !year) return { ok: true as const, value: null }
    if (!day || !month) return { ok: false as const, message: "Pick both the day and the month, or leave the birthday empty." }
    const y = year.trim() ? Number(year) : null
    if (y !== null && (!Number.isInteger(y) || y < 1900 || y > Number(today.slice(0, 4)))) {
      return { ok: false as const, message: `The year should be between 1900 and ${today.slice(0, 4)}, or empty.` }
    }
    const value = { day: Number(day), month: Number(month), year: y }
    if (!isValidBirthday(value)) {
      return { ok: false as const, message: `${monthNames[value.month - 1]}${value.year ? ` ${value.year}` : ""} has no day ${value.day}.` }
    }
    return { ok: true as const, value }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError({ field: "name", message: "Give them a name." })
    const b = birthday()
    if (!b.ok) return setError({ field: "birthday", message: b.message })
    const filled = contacts.filter((c) => c.value.trim())
    if (uploading) return setError({ field: "photo", message: "Wait for the photo to finish uploading." })
    if (lastTalkedOn && lastTalkedOn > today) return setError({ field: "lastTalkedOn", message: "The last conversation can't be in the future." })
    const pendingTag = tagDraft.trim() ? [tagDraft.trim().toLowerCase()] : []
    const payload = {
      name,
      photoFileId,
      tags: [...new Set([...tags, ...pendingTag])],
      birthday: b.value,
      contacts: filled.map((c) => ({ kind: c.kind, value: c.value.trim(), label: c.label.trim() })),
      contactEveryDays: every,
      notes,
    }
    start(async () => {
      const result = person
        ? await safeAction(() => updatePerson({ id: person.id, ...payload }))
        : await safeAction(() => createPerson({ ...payload, lastTalkedOn: lastTalkedOn || null }))
      if (!result.ok) return setError({ field: "form", message: result.error })
      toast.success(person ? "Saved" : `${result.value.name} added`)
      router.push(`/app/people/${result.value.id}`, { transitionTypes: person ? NAV_BACK : NAV_FORWARD })
    })
  }

  const errorFor = (field: string) =>
    error?.field === field ? (
      <p id={`person-${field}-error`} role="alert" className="text-caption text-destructive">
        {error.message}
      </p>
    ) : null
  const invalid = (field: string) => ({
    "aria-invalid": error?.field === field || undefined,
    "aria-describedby": error?.field === field ? `person-${field}-error` : undefined,
  })
  const presetDays = cadencePresets.map((p) => p.days as number)

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 min-w-0 items-center">
        <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 max-w-full text-muted-foreground max-sm:h-11")}>
          <ArrowLeft />
          <span className="truncate">{person ? person.name : "People"}</span>
        </Link>
      </div>

      <form onSubmit={submit} noValidate className="glass grid gap-5 rounded-xl p-4 md:p-6" aria-label={person ? "Edit person" : "New person"}>
        <h1 className="text-card-title">{person ? "Edit person" : "New person"}</h1>

        <div className="flex items-center gap-4">
          <Avatar name={name || "?"} photoFileId={photoFileId} className="size-16 text-heading" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-11 md:h-9" disabled={uploading} onClick={() => photoInput.current?.click()}>
              <Camera />
              {uploading ? "Uploading…" : photoFileId ? "Change photo" : "Add photo"}
            </Button>
            {photoFileId && (
              <Button type="button" variant="ghost" className="h-11 md:h-9" disabled={uploading} onClick={() => setPhotoFileId(null)}>
                Remove
              </Button>
            )}
            <input
              ref={photoInput}
              type="file"
              accept="image/*"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) void pickPhoto(file)
              }}
            />
          </div>
        </div>
        {errorFor("photo")}

        <Field label="Name">
          {(id) => (
            <>
              <Input
                id={id}
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  if (error?.field === "name") setError(null)
                }}
                maxLength={120}
                required
                placeholder="e.g. Anna Nováková"
                autoComplete="off"
                autoFocus={!person}
                className="h-11 text-base md:h-9 md:text-sm"
                {...invalid("name")}
              />
              {errorFor("name")}
            </>
          )}
        </Field>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Relationship and tags</legend>
          <div className="flex flex-wrap items-center gap-1.5">
            {tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setTags(tags.filter((t) => t !== tag))}
                className="text-small flex h-11 items-center gap-1 rounded-lg bg-primary px-3 text-primary-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9"
                aria-label={`Remove tag ${tag}`}
              >
                {tag}
                <X className="size-3.5" />
              </button>
            ))}
            <Input
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={onTagKey}
              onBlur={() => tagDraft.trim() && addTag(tagDraft)}
              placeholder={tags.length ? "Add a tag" : "family, friends, work…"}
              aria-label="Add a tag"
              maxLength={MAX_TAG_LENGTH + 1}
              className="h-11 w-56 max-w-full text-base md:h-9 md:text-sm"
              {...invalid("tags")}
            />
          </div>
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label="Suggested tags">
              {suggestions.map((tag) => (
                <button key={tag} type="button" onClick={() => addTag(tag)} className={chip(false)}>
                  <Plus className="mr-1 inline size-3.5" />
                  {tag}
                </button>
              ))}
            </div>
          )}
          {errorFor("tags")}
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Birthday</legend>
          <div className="grid grid-cols-[5rem_1fr_6rem] gap-2">
            <select aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)} className={selectClass} {...invalid("birthday")}>
              <option value="">Day</option>
              {Array.from({ length: month ? daysInMonth(Number(month), year ? Number(year) : null) : 31 }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
            <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className={selectClass} {...invalid("birthday")}>
              <option value="">Month</option>
              {monthNames.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <Input
              aria-label="Year (optional)"
              inputMode="numeric"
              value={year}
              onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))}
              placeholder="Year"
              className="h-11 text-center text-base tabular-nums md:h-9 md:text-sm"
              {...invalid("birthday")}
            />
          </div>
          {errorFor("birthday")}
          <p className="text-caption text-muted-foreground">The year is optional: with it, you see the age they turn.</p>
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">How to reach them</legend>
          {contacts.map((c) => (
            <div key={c.key} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_8rem_auto]">
              <select
                aria-label="Kind"
                value={c.kind}
                onChange={(e) => setContact(c.key, { kind: e.target.value as ContactKind })}
                className={selectClass}
              >
                {contactKinds.map((k) => (
                  <option key={k} value={k}>
                    {contactKindLabels[k]}
                  </option>
                ))}
              </select>
              <Input
                aria-label={contactKindLabels[c.kind]}
                value={c.value}
                onChange={(e) => setContact(c.key, { value: e.target.value })}
                placeholder={contactPlaceholders[c.kind]}
                maxLength={200}
                inputMode={c.kind === "phone" || c.kind === "whatsapp" ? "tel" : c.kind === "email" ? "email" : undefined}
                autoComplete="off"
                className="h-11 text-base md:h-9 md:text-sm"
              />
              <Input
                aria-label="Label (optional)"
                value={c.label}
                onChange={(e) => setContact(c.key, { label: e.target.value })}
                placeholder="Label: work, home…"
                maxLength={40}
                className="col-span-2 h-11 text-base max-sm:order-last md:h-9 md:text-sm sm:col-span-1"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 md:size-9"
                onClick={() => setContacts((rows) => rows.filter((r) => r.key !== c.key))}
                aria-label="Remove this contact"
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          {contacts.length < MAX_CONTACTS && (
            <div>
              <Button
                type="button"
                variant="ghost"
                className="-ml-2.5 h-11 md:h-9"
                onClick={() => setContacts((rows) => [...rows, { key: nextKey.current++, kind: rows.length ? "email" : "phone", value: "", label: "" }])}
              >
                <Plus />
                {contacts.length ? "Add another" : "Add phone, Telegram, email…"}
              </Button>
            </div>
          )}
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Stay in touch</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How often">
            <button type="button" role="radio" aria-checked={every === null} onClick={() => setEvery(null)} className={chip(every === null)}>
              No reminder
            </button>
            {cadencePresets.map((preset) => (
              <button
                key={preset.days}
                type="button"
                role="radio"
                aria-checked={every === preset.days}
                onClick={() => setEvery(preset.days)}
                className={chip(every === preset.days)}
              >
                {preset.label}
              </button>
            ))}
            {every !== null && !presetDays.includes(every) && (
              <button type="button" role="radio" aria-checked className={chip(true)}>
                {cadenceLabel(every)}
              </button>
            )}
          </div>
          <p className="text-caption text-muted-foreground">
            {every === null
              ? "No nudges about this person."
              : "When it's been longer than that, they show under Time to catch up and in osbot's Saturday nudge."}
          </p>
        </fieldset>

        {!person && (
          <Field label="Last talked (optional)" hint="Starts their timeline, so the reminder counts from then.">
            {(id) => (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id={id}
                  type="date"
                  value={lastTalkedOn}
                  max={today}
                  onChange={(e) => {
                    setLastTalkedOn(e.target.value)
                    if (error?.field === "lastTalkedOn") setError(null)
                  }}
                  className={cn(fieldClass, "h-11 w-auto tabular-nums md:h-9 dark:[color-scheme:dark]")}
                  {...invalid("lastTalkedOn")}
                />
                <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setLastTalkedOn(today)}>
                  Today
                </Button>
                {errorFor("lastTalkedOn")}
              </div>
            )}
          </Field>
        )}

        <Field label="Notes (optional)" hint="Partner and kids' names, what they're into, what you talked about.">
          {(id) => (
            <textarea
              id={id}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={5000}
              rows={3}
              placeholder="e.g. Met at the Prague JS meetup. Loves climbing; daughter Ema (2019)."
              className={cn(fieldClass, "field-sizing-content h-auto min-h-20 resize-none py-2 text-base leading-6 md:text-sm")}
            />
          )}
        </Field>

        {errorFor("form")}
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
          <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending || uploading}>
            {person ? "Save changes" : "Add person"}
          </Button>
          <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            Cancel
          </Link>
        </div>
      </form>
    </article>
  )
}
