import "server-only"
import { z } from "zod"
import { and, asc, desc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import {
  budgetCategories,
  budgetSettings,
  budgetTransactions,
  calendarEvents,
  documentsDocuments,
  filesFiles,
  filesFolders,
  tripsDocuments,
  tripsFiles,
  tripsItems,
  tripsPacking,
  tripsPackingTemplates,
  tripsTrips as tr,
} from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import { convertOn } from "@/modules/budget/fx/convert"
import { rateBookFor, rateDay } from "@/modules/budget/fx/rates"
import { toEventRow } from "@/modules/calendar/schema"
import { forecastAt } from "@/modules/weather/client"
import { ownerClock } from "./lib/dates"
import { checkDocuments } from "./lib/documents-check"
import { itemsOn, type PlanItem } from "./lib/itinerary"
import { builtinByRef, builtinRef, builtinTemplates, MAX_PACKING_ITEMS, MAX_TEMPLATE_ITEMS, newItems, packingProgress } from "./lib/packing"
import { countdown, effectiveStatus, sortTrips } from "./lib/status"
import { slugTag, uniqueTag } from "./lib/tag"
import { tripForecast } from "./lib/weather"
import {
  addItemInput,
  addPackingInput,
  applyTemplateInput,
  attachFilesInput,
  createTripInput,
  detachFileInput,
  itemIdInput,
  listTripsInput,
  packingItemIdInput,
  renamePackingInput,
  resetPackingInput,
  saveTemplateInput,
  setCoverInput,
  setDocumentsInput,
  setPackedInput,
  templateIdInput,
  tripIdInput,
  TRIPS_FOLDER,
  updateItemInput,
  updateTripInput,
  type AttachedFile,
  type PackingItem,
  type PackingTemplate,
  type TripBudget,
  type TripDestination,
  type TripDetail,
  type TripStatus,
  type TripSummary,
  type TripToday,
  type TripWeather,
} from "./schema"

/** A message the UI, MCP and the bot can show as is (a missing trip, a taken tag…). */
export class TripInputError extends Error {}

const RECENT_TRANSACTIONS = 8
const emptyInput = z.object({})

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

export const tripUrl = (id: string) => `${baseUrl()}/app/trips/${id}`

const columns = {
  id: tr.id,
  name: tr.name,
  destinations: tr.destinations,
  startsOn: tr.startsOn,
  endsOn: tr.endsOn,
  status: tr.status,
  notes: tr.notes,
  coverFileId: tr.coverFileId,
  folderId: tr.folderId,
  calendarEventId: tr.calendarEventId,
  budgetTag: tr.budgetTag,
  plannedBudgetMinor: tr.plannedBudgetMinor,
  plannedCurrency: tr.plannedCurrency,
  validityMonths: tr.validityMonths,
  createdAt: tr.createdAt,
  updatedAt: tr.updatedAt,
}

export type TripRow = {
  id: string
  name: string
  destinations: TripDestination[]
  startsOn: string
  endsOn: string
  status: TripStatus | null
  notes: string
  coverFileId: string | null
  folderId: string | null
  calendarEventId: string | null
  budgetTag: string
  plannedBudgetMinor: number | null
  plannedCurrency: string | null
  validityMonths: number
  createdAt: Date
  updatedAt: Date
}

const NO_PACKING = { packed: 0, total: 0 }

function toSummary(row: TripRow, today: string, packing: { packed: number; total: number } = NO_PACKING): TripSummary {
  return {
    id: row.id,
    name: row.name,
    destinations: row.destinations,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    statusSet: row.status,
    status: effectiveStatus(row, today),
    countdown: countdown(row.startsOn, row.endsOn, today),
    coverFileId: row.coverFileId,
    budgetTag: row.budgetTag,
    packing: {
      ...packing,
      percent: packing.total ? Math.round((packing.packed / packing.total) * 100) : 0,
    },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** The viewer's day and clock: "today" depends on their zone, not the server's. */
async function viewerClock(now?: Date) {
  // The session first: reading the clock before any request data breaks prerendering.
  const viewer = await requireViewer()
  return { ...ownerClock(viewer.timezone, now ?? new Date()), timezone: viewer.timezone }
}

async function findRow(tx: Tx, id: string): Promise<TripRow | null> {
  const [row] = await tx.select(columns).from(tr).where(eq(tr.id, id))
  return row ?? null
}

async function requireRow(tx: Tx, id: string): Promise<TripRow> {
  const row = await findRow(tx, id)
  if (!row) throw new TripInputError("That trip doesn't exist anymore.")
  return row
}

/** Packed / total per trip. */
async function packingCounts(tx: Tx, ids: string[]) {
  const map = new Map<string, { packed: number; total: number }>()
  if (!ids.length) return map
  const rows = await tx
    .select({
      tripId: tripsPacking.tripId,
      total: sql<number>`count(*)::int`,
      packed: sql<number>`(count(*) filter (where ${tripsPacking.checked}))::int`,
    })
    .from(tripsPacking)
    .where(inArray(tripsPacking.tripId, ids))
    .groupBy(tripsPacking.tripId)
  for (const row of rows) map.set(row.tripId, { packed: row.packed, total: row.total })
  return map
}

const itemColumns = {
  id: tripsItems.id,
  kind: tripsItems.kind,
  title: tripsItems.title,
  day: tripsItems.day,
  startTime: tripsItems.startTime,
  endsOn: tripsItems.endsOn,
  endTime: tripsItems.endTime,
  address: tripsItems.address,
  bookingRef: tripsItems.bookingRef,
  url: tripsItems.url,
  notes: tripsItems.notes,
  createdAt: tripsItems.createdAt,
}

/** Postgres gives "09:30:00"; the app speaks "09:30". */
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null)

function toPlanItem(
  row: {
    startTime: string | null
    endTime: string | null
    createdAt: Date
  } & Omit<PlanItem, "startTime" | "endTime" | "createdAt">,
): PlanItem {
  return {
    ...row,
    startTime: hhmm(row.startTime),
    endTime: hhmm(row.endTime),
    createdAt: row.createdAt.toISOString(),
  }
}

async function planItems(tx: Tx, tripId: string): Promise<PlanItem[]> {
  const rows = await tx.select(itemColumns).from(tripsItems).where(eq(tripsItems.tripId, tripId))
  return rows.map(toPlanItem)
}

async function attachedFiles(tx: Tx, tripId: string): Promise<AttachedFile[]> {
  return tx
    .select({
      id: filesFiles.id,
      name: filesFiles.name,
      size: filesFiles.sizeBytes,
      mime: filesFiles.mime,
    })
    .from(tripsFiles)
    .innerJoin(filesFiles, eq(filesFiles.id, tripsFiles.fileId))
    .where(eq(tripsFiles.tripId, tripId))
    .orderBy(asc(tripsFiles.createdAt), asc(filesFiles.name))
}

async function packingItems(tx: Tx, tripId: string): Promise<PackingItem[]> {
  return tx
    .select({
      id: tripsPacking.id,
      text: tripsPacking.text,
      checked: tripsPacking.checked,
      position: tripsPacking.position,
    })
    .from(tripsPacking)
    .where(eq(tripsPacking.tripId, tripId))
    .orderBy(asc(tripsPacking.position), asc(tripsPacking.createdAt))
}

/** The trip's documents: names, kinds and expiry dates only (never numbers, never notes). */
async function neededDocuments(tx: Tx, tripId: string) {
  return tx
    .select({
      id: documentsDocuments.id,
      name: documentsDocuments.name,
      kind: documentsDocuments.kind,
      expiresOn: documentsDocuments.expiresOn,
    })
    .from(tripsDocuments)
    .innerJoin(documentsDocuments, eq(documentsDocuments.id, tripsDocuments.documentId))
    .where(eq(tripsDocuments.tripId, tripId))
}

async function detail(tx: Tx, id: string, today: string): Promise<TripDetail | null> {
  const row = await findRow(tx, id)
  if (!row) return null
  const [items, files, packing, docs] = await Promise.all([planItems(tx, id), attachedFiles(tx, id), packingItems(tx, id), neededDocuments(tx, id)])
  return {
    ...toSummary(row, today, packingProgress(packing)),
    today,
    notes: row.notes,
    plannedBudgetMinor: row.plannedBudgetMinor,
    plannedCurrency: row.plannedCurrency,
    validityMonths: row.validityMonths,
    folderId: row.folderId,
    calendarEventId: row.calendarEventId,
    items,
    files,
    packingItems: packing,
    documents: checkDocuments(docs, row, today),
  }
}

// --- links into other modules ---------------------------------------------------------

async function tagsInUse(tx: Tx, exceptId?: string) {
  const rows = await tx
    .select({ tag: tr.budgetTag })
    .from(tr)
    .where(exceptId ? ne(tr.id, exceptId) : undefined)
  return rows.map((r) => r.tag)
}

async function baseCurrency(tx: Tx) {
  const [row] = await tx.select({ currency: budgetSettings.baseCurrency }).from(budgetSettings).limit(1)
  return row?.currency ?? "CZK"
}

/** What the trip form needs: the viewer's day (for "now: ongoing") and the Budget's base currency. */
export async function formContext(): Promise<{
  today: string
  baseCurrency: string
}> {
  const { today } = await viewerClock()
  return { today, baseCurrency: await asViewer(baseCurrency) }
}

/**
 * The all-day Calendar event the trip owns: created, kept in step with the
 * trip's name, dates and destinations, or removed. Calendar shows it read-only
 * and sends changes here (calendar/actions.ts).
 */
async function syncCalendar(tx: Tx, row: TripRow, wanted: boolean, timezone: string) {
  const [existing] = row.calendarEventId
    ? await tx.select({ id: calendarEvents.id }).from(calendarEvents).where(eq(calendarEvents.id, row.calendarEventId))
    : []
  if (!wanted) {
    if (existing) await tx.delete(calendarEvents).where(eq(calendarEvents.id, existing.id))
    if (row.calendarEventId) await tx.update(tr).set({ calendarEventId: null }).where(eq(tr.id, row.id))
    return
  }
  const url = baseUrl()
  const event = toEventRow({
    title: row.name,
    notes: url ? `Trip in anwar.os: ${tripUrl(row.id)}` : "",
    location: row.destinations
      .map((d) => d.name)
      .join(" · ")
      .slice(0, 300),
    category: "travel",
    allDay: true,
    startDate: row.startsOn,
    endDate: row.endsOn,
    timezone,
    repeat: null,
    reminders: [],
  })
  if (existing) {
    await tx.update(calendarEvents).set(event).where(eq(calendarEvents.id, existing.id))
    return
  }
  const [made] = await tx.insert(calendarEvents).values(event).returning({ id: calendarEvents.id })
  await tx.update(tr).set({ calendarEventId: made!.id }).where(eq(tr.id, row.id))
}

/** Files → Trips → "<name> <yyyy-mm>", made on first use; kept on the trip. */
export async function tripFolder(tripId: string): Promise<string> {
  return asViewer(async (tx) => {
    const row = await requireRow(tx, tripId)
    if (row.folderId) {
      const [found] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(eq(filesFolders.id, row.folderId))
      if (found) return found.id
    }
    const top = and(isNull(filesFolders.parentId), eq(filesFolders.name, TRIPS_FOLDER))
    await tx.insert(filesFolders).values({ name: TRIPS_FOLDER, parentId: null }).onConflictDoNothing()
    const [parent] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    const base = `${row.name.replace(/[/\\]/g, "-")} ${row.startsOn.slice(0, 7)}`.slice(0, 110)
    const siblings = await tx.select({ name: filesFolders.name }).from(filesFolders).where(eq(filesFolders.parentId, parent!.id))
    const taken = new Set(siblings.map((s) => s.name))
    let name = base
    for (let n = 2; taken.has(name); n++) name = `${base} (${n})`
    const [folder] = await tx.insert(filesFolders).values({ name, parentId: parent!.id }).returning({ id: filesFolders.id })
    await tx.update(tr).set({ folderId: folder!.id }).where(eq(tr.id, tripId))
    return folder!.id
  })
}

async function attach(tx: Tx, tripId: string, fileIds: string[]) {
  const found = await tx.select({ id: filesFiles.id }).from(filesFiles).where(inArray(filesFiles.id, fileIds))
  if (found.length !== fileIds.length) throw new TripInputError("One of the files no longer exists. Pick it again.")
  await tx
    .insert(tripsFiles)
    .values(fileIds.map((fileId) => ({ tripId, fileId })))
    .onConflictDoNothing({ target: [tripsFiles.tripId, tripsFiles.fileId] })
}

async function setNeededDocuments(tx: Tx, tripId: string, documentIds: string[]) {
  if (documentIds.length) {
    const found = await tx.select({ id: documentsDocuments.id }).from(documentsDocuments).where(inArray(documentsDocuments.id, documentIds))
    if (found.length !== documentIds.length) throw new TripInputError("One of the documents no longer exists. Pick it again.")
  }
  await tx.delete(tripsDocuments).where(eq(tripsDocuments.tripId, tripId))
  if (documentIds.length) await tx.insert(tripsDocuments).values(documentIds.map((documentId) => ({ tripId, documentId })))
}

async function appendPacking(tx: Tx, tripId: string, texts: string[]) {
  const current = await packingItems(tx, tripId)
  const adding = newItems(
    current.map((i) => i.text),
    texts,
  ).slice(0, Math.max(0, MAX_PACKING_ITEMS - current.length))
  if (!adding.length) return 0
  const start = current.reduce((max, i) => Math.max(max, i.position), -1) + 1
  await tx.insert(tripsPacking).values(adding.map((text, i) => ({ tripId, text, position: start + i })))
  return adding.length
}

function isViolation(error: unknown, code: string) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === code || e.cause?.code === code
}

/** Runs `fn`, turning a taken tag and out-of-range values into messages people can act on. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (isViolation(error, "23505")) throw new TripInputError("Another trip already uses that budget tag. Pick another one.")
    if (isViolation(error, "23514")) throw new TripInputError("Check the dates and amounts: something is out of range (a trip lasts up to a year).")
    throw error
  }
}

// --- budget and weather -----------------------------------------------------------------

/** The trip's spending: Budget transactions tagged with its tag, in the base currency. */
export async function tripBudget(row: Pick<TripRow, "budgetTag" | "plannedBudgetMinor" | "plannedCurrency">, today: string): Promise<TripBudget> {
  const { base, rows } = await asViewer(async (tx) => ({
    base: await baseCurrency(tx),
    rows: await tx
      .select({
        id: budgetTransactions.id,
        occurredOn: budgetTransactions.occurredOn,
        note: budgetTransactions.note,
        categoryName: budgetCategories.name,
        amountMinor: budgetTransactions.amountMinor,
        currency: budgetTransactions.currency,
      })
      .from(budgetTransactions)
      .leftJoin(budgetCategories, eq(budgetCategories.id, budgetTransactions.categoryId))
      .where(
        and(
          isNull(budgetTransactions.transferId),
          sql`exists (select 1 from unnest(${budgetTransactions.tags}) tag where lower(tag) = lower(${row.budgetTag}))`,
        ),
      )
      .orderBy(desc(budgetTransactions.occurredOn), desc(budgetTransactions.createdAt)),
  }))

  const needs = rows.filter((r) => r.currency !== base).map((r) => ({ currency: r.currency, day: r.occurredOn }))
  const planned = row.plannedBudgetMinor !== null && row.plannedCurrency ? { minor: row.plannedBudgetMinor, currency: row.plannedCurrency } : null
  const plannedForeign = planned && planned.currency !== base ? planned : null
  if (plannedForeign) needs.push({ currency: plannedForeign.currency, day: rateDay(today) })
  const book = needs.length ? await rateBookFor(needs, base) : null

  let spent = 0
  let approximate = false
  const unconverted = new Map<string, number>()
  const baseOf = new Map<string, number | null>()
  for (const r of rows) {
    const converted =
      r.currency === base ? { minor: r.amountMinor, approximate: false } : book && convertOn(book, r.amountMinor, r.currency, r.occurredOn, base)
    if (!converted) {
      unconverted.set(r.currency, (unconverted.get(r.currency) ?? 0) - r.amountMinor)
      baseOf.set(r.id, null)
      continue
    }
    approximate ||= converted.approximate
    spent -= converted.minor
    baseOf.set(r.id, converted.minor)
  }

  let plannedMinor: number | null = planned?.minor ?? null
  if (plannedForeign) {
    const converted = book && convertOn(book, plannedForeign.minor, plannedForeign.currency, rateDay(today), base)
    plannedMinor = converted?.minor ?? null
    approximate ||= converted?.approximate ?? false
  }

  return {
    tag: row.budgetTag,
    currency: base,
    plannedMinor,
    plannedOriginal: plannedForeign,
    spentMinor: spent,
    count: rows.length,
    unconverted: [...unconverted].map(([currency, minor]) => ({
      currency,
      minor,
    })),
    approximate,
    recent: rows.slice(0, RECENT_TRANSACTIONS).map((r) => ({ ...r, baseMinor: baseOf.get(r.id) ?? null })),
  }
}

/** The forecast at each destination for the trip's days (the weather module's, cached and timed out there). */
export async function tripWeather(row: Pick<TripRow, "destinations" | "startsOn" | "endsOn">, today: string): Promise<TripWeather> {
  return Promise.all(
    row.destinations.map(async (place) => {
      const shape = tripForecast(null, row.startsOn, row.endsOn, today)
      // Past trips and trips beyond the window don't ask Open-Meteo at all.
      if (shape.state === "past" || shape.state === "later") return { place, forecast: shape }
      return {
        place,
        forecast: tripForecast(await forecastAt(place), row.startsOn, row.endsOn, today),
      }
    }),
  )
}

/** The trip under way on the viewer's day (the earliest one, if several), with that day's plan. */
export async function tripToday(now?: Date): Promise<TripToday> {
  const clock = await viewerClock(now)
  return asViewer(async (tx) => {
    const rows = await tx
      .select(columns)
      .from(tr)
      .where(and(sql`${tr.startsOn} <= ${clock.today}`, sql`${tr.endsOn} >= ${clock.today}`))
      .orderBy(asc(tr.startsOn), asc(tr.name))
    const row = rows.find((r) => effectiveStatus(r, clock.today) === "ongoing")
    if (!row) return null
    const items = itemsOn(await planItems(tx, row.id), clock.today)
    return {
      id: row.id,
      name: row.name,
      dayLabel: countdown(row.startsOn, row.endsOn, clock.today),
      today: clock.today,
      items: items.map(({ item, ending }) => ({
        title: item.title,
        kind: item.kind,
        time: ending ? item.endTime : item.startTime,
        ending,
        address: item.address,
      })),
      url: tripUrl(row.id),
    }
  })
}

// --- actions ---------------------------------------------------------------------------

// Every action runs through asViewer(), so RLS scopes it to the signed-in user.
export const actions = {
  list: defineAction({
    description:
      "The user's trips: ongoing first, then upcoming (soonest first), then done (latest first). Each with its destinations, dates, status (planned / ongoing / done: set by hand, or from the dates), a countdown ('in 12 days', 'Day 3 of 8'), its Budget tag and packing progress. Optionally filtered by text (name, destination, notes) and by status.",
    kind: "read",
    input: listTripsInput,
    handler: async ({ query, status, limit }): Promise<TripSummary[]> => {
      const { today } = await viewerClock()
      return asViewer(async (tx) => {
        const where: SQL[] = []
        if (query) {
          const pattern = likeContains(query)
          where.push(or(foldedLike(tr.name, pattern), foldedLike(tr.notes, pattern), sql`app.search_fold(${tr.destinations}::text) like app.search_fold(${pattern})`)!)
        }
        const rows = await tx
          .select(columns)
          .from(tr)
          .where(where.length ? and(...where) : undefined)
          .orderBy(desc(tr.startsOn))
          .limit(500)
        const counts = await packingCounts(
          tx,
          rows.map((r) => r.id),
        )
        const trips = rows.map((row) => toSummary(row, today, counts.get(row.id)))
        return sortTrips(status ? trips.filter((t) => t.status === status) : trips).slice(0, limit)
      })
    },
  }),
  get: defineAction({
    description:
      "One trip in full: dates, destinations, status, notes, the day-by-day plan (transport, stays, activities with times, addresses, booking references and links), attached tickets and bookings (Files items), the packing list, and the documents check (each needed ID document and whether it expires before, during or too soon after the trip). Null if it doesn't exist. Budget and weather are separate actions.",
    kind: "read",
    input: tripIdInput,
    handler: async ({ id }): Promise<TripDetail | null> => {
      const { today } = await viewerClock()
      return asViewer((tx) => detail(tx, id, today))
    },
  }),
  budget: defineAction({
    description:
      "A trip's money: the planned budget and what was spent, in the Budget's base currency. Spent = Budget transactions carrying the trip's tag (e.g. #lisbon), transfers left out, other currencies converted at the ČNB rate of each transaction's day; amounts no rate could convert are listed apart. Also the latest tagged transactions. Amounts are minor units. Null if the trip doesn't exist.",
    kind: "read",
    input: tripIdInput,
    handler: async ({ id }): Promise<TripBudget | null> => {
      const { today } = await viewerClock()
      const row = await asViewer((tx) => findRow(tx, id))
      return row && tripBudget(row, today)
    },
  }),
  weather: defineAction({
    description:
      "The weather forecast at each of a trip's destinations for the trip's days, when they're within the forecast window (the next 5 days); otherwise when the forecast will reach the first day, or that the trip is over. Temperatures in °C. Null if the trip doesn't exist.",
    kind: "read",
    input: tripIdInput,
    handler: async ({ id }): Promise<TripWeather | null> => {
      const { today } = await viewerClock()
      const row = await asViewer((tx) => findRow(tx, id))
      return row && tripWeather(row, today)
    },
  }),
  today: defineAction({
    description: "The trip under way today, if any: its name, 'Day 3 of 8', and today's plan (items starting today, and stays ending today), in time order.",
    kind: "read",
    input: emptyInput,
    handler: async (): Promise<TripToday> => tripToday(),
  }),
  create: defineAction({
    description:
      "Add a trip: a name, its dates (YYYY-MM-DD, both days included, up to a year), destinations (places from weather_searchPlaces, passed as is), optional status (planned / ongoing / done; omitted = from the dates) and notes. budgetTag is the Budget tag its expenses carry (omitted = made from the name); plannedBudgetMinor an optional budget in minor units (plannedCurrency, default the Budget's base currency). documentIds: the ID documents to check (omitted = the user's passports); validityMonths: how long after the return a passport or ID card must stay valid (default 6). inCalendar (default true) shows it as an all-day span in Calendar.",
    kind: "write",
    input: createTripInput,
    handler: async ({ documentIds, inCalendar, budgetTag, plannedCurrency, ...fields }): Promise<TripDetail> => {
      const clock = await viewerClock()
      return asViewer((tx) =>
        guarded(async () => {
          const tag = uniqueTag(budgetTag ?? slugTag(fields.name), budgetTag ? [] : await tagsInUse(tx))
          const currency = fields.plannedBudgetMinor === null ? null : (plannedCurrency ?? (await baseCurrency(tx)))
          const [row] = await tx
            .insert(tr)
            .values({ ...fields, budgetTag: tag, plannedCurrency: currency })
            .returning(columns)
          const ids =
            documentIds ??
            (await tx.select({ id: documentsDocuments.id }).from(documentsDocuments).where(eq(documentsDocuments.kind, "passport"))).map((d) => d.id)
          await setNeededDocuments(tx, row!.id, ids)
          await syncCalendar(tx, row!, inCalendar, clock.timezone)
          return (await detail(tx, row!.id, clock.today))!
        }),
      )
    },
  }),
  update: defineAction({
    description:
      "Change a trip: only the fields given change (name, destinations, dates, status — null = from the dates —, notes, budgetTag, plannedBudgetMinor / plannedCurrency, validityMonths). inCalendar true / false adds or removes its all-day Calendar event; its event follows the trip's name, dates and destinations either way.",
    kind: "write",
    input: updateTripInput,
    handler: async ({ id, inCalendar, ...fields }): Promise<TripDetail> => {
      const clock = await viewerClock()
      return asViewer((tx) =>
        guarded(async () => {
          const current = await requireRow(tx, id)
          const startsOn = fields.startsOn ?? current.startsOn
          const endsOn = fields.endsOn ?? current.endsOn
          if (endsOn < startsOn) throw new TripInputError("The trip can't end before it starts.")
          const set: Partial<typeof tr.$inferInsert> = {}
          for (const key of ["name", "destinations", "startsOn", "endsOn", "status", "notes", "budgetTag", "validityMonths"] as const) {
            if (fields[key] !== undefined) (set as Record<string, unknown>)[key] = fields[key]
          }
          if (fields.plannedBudgetMinor !== undefined) {
            set.plannedBudgetMinor = fields.plannedBudgetMinor
            set.plannedCurrency = fields.plannedBudgetMinor === null ? null : (fields.plannedCurrency ?? current.plannedCurrency ?? (await baseCurrency(tx)))
          } else if (fields.plannedCurrency !== undefined && current.plannedBudgetMinor !== null && fields.plannedCurrency !== null) {
            set.plannedCurrency = fields.plannedCurrency
          }
          const [row] = Object.keys(set).length ? await tx.update(tr).set(set).where(eq(tr.id, id)).returning(columns) : [current]
          await syncCalendar(tx, row!, inCalendar ?? current.calendarEventId !== null, clock.timezone)
          return (await detail(tx, id, clock.today))!
        }),
      )
    },
  }),
  delete: defineAction({
    description:
      "Permanently delete a trip with its plan and packing list, and its Calendar event. Attached files stay in Files; tagged transactions stay in Budget.",
    kind: "write",
    input: tripIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const row = await findRow(tx, id)
        if (!row) return { deleted: 0 }
        await tx.delete(tr).where(eq(tr.id, id))
        if (row.calendarEventId) await tx.delete(calendarEvents).where(eq(calendarEvents.id, row.calendarEventId))
        return { deleted: 1 }
      }),
  }),
  addItem: defineAction({
    description:
      "Add an item to a trip's plan: kind (transport, stay, activity, other), a title, its day (YYYY-MM-DD), optional start and end times (HH:MM, the place's local time), endsOn for what spans days (a stay's check-out day), the address, a booking reference, a link and notes.",
    kind: "write",
    input: addItemInput,
    handler: async ({ tripId, ...fields }): Promise<PlanItem> =>
      asViewer(async (tx) => {
        await requireRow(tx, tripId)
        const [row] = await guarded(() =>
          tx
            .insert(tripsItems)
            .values({ tripId, ...fields })
            .returning(itemColumns),
        )
        return toPlanItem(row!)
      }),
  }),
  updateItem: defineAction({
    description: "Change an item of a trip's plan: only the fields given change.",
    kind: "write",
    input: updateItemInput,
    handler: async ({ id, ...fields }): Promise<PlanItem> =>
      asViewer(async (tx) => {
        const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
        const rows = Object.keys(set).length
          ? await guarded(() => tx.update(tripsItems).set(set).where(eq(tripsItems.id, id)).returning(itemColumns))
          : await tx.select(itemColumns).from(tripsItems).where(eq(tripsItems.id, id))
        if (!rows[0]) throw new TripInputError("That item isn't in the plan anymore.")
        return toPlanItem(rows[0])
      }),
  }),
  deleteItem: defineAction({
    description: "Remove an item from a trip's plan.",
    kind: "write",
    input: itemIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => ({
        deleted: (await tx.delete(tripsItems).where(eq(tripsItems.id, id)).returning({ id: tripsItems.id })).length,
      })),
  }),
  attachFiles: defineAction({
    description: "Attach Files items (tickets, booking confirmations) to a trip by their ids. They stay where they are in Files.",
    kind: "write",
    input: attachFilesInput,
    handler: async ({ id, fileIds }): Promise<AttachedFile[]> =>
      asViewer(async (tx) => {
        await requireRow(tx, id)
        await attach(tx, id, fileIds)
        return attachedFiles(tx, id)
      }),
  }),
  detachFile: defineAction({
    description: "Detach a file from a trip. The file stays in Files.",
    kind: "write",
    input: detachFileInput,
    handler: async ({ id, fileId }): Promise<AttachedFile[]> =>
      asViewer(async (tx) => {
        await tx.delete(tripsFiles).where(and(eq(tripsFiles.tripId, id), eq(tripsFiles.fileId, fileId)))
        return attachedFiles(tx, id)
      }),
  }),
  setDocuments: defineAction({
    description:
      "Pick the ID documents (Documents ids) a trip needs; replaces the current choice. Optionally validityMonths: how long after the return a passport or ID card must stay valid (0–24). Returns the documents check.",
    kind: "write",
    input: setDocumentsInput,
    handler: async ({ id, documentIds, validityMonths }): Promise<TripDetail["documents"]> => {
      const { today } = await viewerClock()
      return asViewer(async (tx) => {
        let row = await requireRow(tx, id)
        await setNeededDocuments(tx, id, documentIds)
        if (validityMonths !== undefined && validityMonths !== row.validityMonths) {
          ;[row] = await tx.update(tr).set({ validityMonths }).where(eq(tr.id, id)).returning(columns)
        }
        return checkDocuments(await neededDocuments(tx, id), row!, today)
      })
    },
  }),
  addPacking: defineAction({
    description: "Add things to a trip's packing list (one per entry). Ones already on the list (same text, any case) are skipped.",
    kind: "write",
    input: addPackingInput,
    handler: async ({ id, items }): Promise<PackingItem[]> =>
      asViewer(async (tx) => {
        await requireRow(tx, id)
        await appendPacking(tx, id, items)
        return packingItems(tx, id)
      }),
  }),
  setPacked: defineAction({
    description: "Tick a packing list item as packed, or untick it.",
    kind: "write",
    input: setPackedInput,
    handler: async ({ itemId, checked }) =>
      asViewer(async (tx) => {
        const [row] = await tx
          .update(tripsPacking)
          .set({ checked })
          .where(eq(tripsPacking.id, itemId))
          .returning({ id: tripsPacking.id, checked: tripsPacking.checked })
        if (!row) throw new TripInputError("That item isn't on the list anymore.")
        return row
      }),
  }),
  renamePacking: defineAction({
    description: "Change the text of a packing list item.",
    kind: "write",
    input: renamePackingInput,
    handler: async ({ itemId, text }) =>
      asViewer(async (tx) => {
        const [row] = await tx.update(tripsPacking).set({ text }).where(eq(tripsPacking.id, itemId)).returning({ id: tripsPacking.id, text: tripsPacking.text })
        if (!row) throw new TripInputError("That item isn't on the list anymore.")
        return row
      }),
  }),
  deletePacking: defineAction({
    description: "Remove an item from a packing list.",
    kind: "write",
    input: packingItemIdInput,
    handler: async ({ itemId }) =>
      asViewer(async (tx) => ({
        deleted: (await tx.delete(tripsPacking).where(eq(tripsPacking.id, itemId)).returning({ id: tripsPacking.id })).length,
      })),
  }),
  resetPacking: defineAction({
    description: "Untick every item of a trip's packing list (to pack again for the way back).",
    kind: "write",
    input: resetPackingInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => ({
        unticked: (
          await tx
            .update(tripsPacking)
            .set({ checked: false })
            .where(and(eq(tripsPacking.tripId, id), eq(tripsPacking.checked, true)))
            .returning({ id: tripsPacking.id })
        ).length,
      })),
  }),
  templates: defineAction({
    description: "Packing list templates: the built-in ones (Weekend, Beach, Winter: ref 'builtin:<key>') and the user's own (ref = id), each with its items.",
    kind: "read",
    input: emptyInput,
    handler: async (): Promise<PackingTemplate[]> =>
      asViewer(async (tx) => {
        const own = await tx
          .select({
            id: tripsPackingTemplates.id,
            name: tripsPackingTemplates.name,
            items: tripsPackingTemplates.items,
          })
          .from(tripsPackingTemplates)
          .orderBy(asc(tripsPackingTemplates.name))
        return [
          ...builtinTemplates.map((t) => ({
            ref: builtinRef(t.key),
            name: t.name,
            items: [...t.items],
            builtin: true,
          })),
          ...own.map((t) => ({
            ref: t.id,
            name: t.name,
            items: t.items,
            builtin: false,
          })),
        ]
      }),
  }),
  applyTemplate: defineAction({
    description: "Copy a packing template's items into a trip's list (ref from templates). Items already on the list are skipped. Returns how many were added.",
    kind: "write",
    input: applyTemplateInput,
    handler: async ({ id, template }) =>
      asViewer(async (tx) => {
        await requireRow(tx, id)
        let items: readonly string[] | null = builtinByRef(template)?.items ?? null
        if (!items) {
          const [own] = /^[0-9a-f-]{36}$/i.test(template)
            ? await tx.select({ items: tripsPackingTemplates.items }).from(tripsPackingTemplates).where(eq(tripsPackingTemplates.id, template))
            : []
          if (!own) throw new TripInputError("That template doesn't exist anymore.")
          items = own.items
        }
        return { added: await appendPacking(tx, id, [...items]) }
      }),
  }),
  saveTemplate: defineAction({
    description: "Save a trip's packing list (its items, unticked) as a template of the user's own, under a name. A template with the same name is replaced.",
    kind: "write",
    input: saveTemplateInput,
    handler: async ({ id, name }) =>
      asViewer(async (tx) => {
        await requireRow(tx, id)
        const items = (await packingItems(tx, id)).map((i) => i.text).slice(0, MAX_TEMPLATE_ITEMS)
        if (!items.length) throw new TripInputError("The packing list is empty: add a few things first.")
        const [existing] = await tx
          .select({ id: tripsPackingTemplates.id })
          .from(tripsPackingTemplates)
          .where(sql`lower(${tripsPackingTemplates.name}) = lower(${name})`)
        if (existing) {
          await tx.update(tripsPackingTemplates).set({ name, items }).where(eq(tripsPackingTemplates.id, existing.id))
          return { ref: existing.id, name, items: items.length }
        }
        const [made] = await tx.insert(tripsPackingTemplates).values({ name, items }).returning({ id: tripsPackingTemplates.id })
        return { ref: made!.id, name, items: items.length }
      }),
  }),
  deleteTemplate: defineAction({
    description: "Delete one of the user's own packing templates (built-in ones can't be deleted). Lists already copied into trips stay.",
    kind: "write",
    input: templateIdInput,
    handler: async ({ templateId }) =>
      asViewer(async (tx) => ({
        deleted: (await tx.delete(tripsPackingTemplates).where(eq(tripsPackingTemplates.id, templateId)).returning({ id: tripsPackingTemplates.id })).length,
      })),
  }),
  setCover: defineAction({
    description: "Set a trip's cover picture to one of the user's pictures in Files (by file id), or remove it with null.",
    kind: "write",
    input: setCoverInput,
    handler: async ({ id, fileId }) =>
      asViewer(async (tx) => {
        if (fileId) {
          const [file] = await tx.select({ mime: filesFiles.mime }).from(filesFiles).where(eq(filesFiles.id, fileId))
          if (!file?.mime.startsWith("image/") || file.mime === "image/svg+xml") throw new TripInputError("The cover has to be a picture from Files.")
        }
        const [row] = await tx.update(tr).set({ coverFileId: fileId }).where(eq(tr.id, id)).returning({ id: tr.id, coverFileId: tr.coverFileId })
        if (!row) throw new TripInputError("That trip doesn't exist anymore.")
        return row
      }),
  }),
}

export { columns as tripColumns }
