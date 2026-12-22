import "server-only"
import { eq } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { internalApi, InternalApiError, parseInput } from "@/core/internal-api"
import { hasModule } from "@/core/module-actions"
import { warrantiesItems } from "@/db/schema"
import { MAX_IMAGE_BASE64 } from "@/modules/assistant/lib/protocol"
import { BUDGET_BOT_SIGNATURE_HEADERS } from "@/modules/budget/bot-api/lib"
import { FilesError } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { createItem, transactionOf, WarrantyInputError } from "./actions"
import { saveBytes } from "./files"
import { formatDate } from "./lib/dates"
import { DEFAULT_MONTHS } from "./lib/period"
import { imageMime, purchaseName } from "./lib/receipt"

// POST /api/internal/budget-bot/warranty: the expense bot's "🛡 Add warranty"
// on the card of an expense it just saved from a receipt photo. One tap
// creates the purchase with the name, shop, day and price prefilled (from what
// the bot read off the receipt, else from the Budget transaction itself),
// linked to that transaction, with the photo kept in Files → Warranties as its
// receipt. Tapping again finds the same purchase instead of a second one.
//
// Same secret, headers and owner as the rest of the expense bot's API
// (src/modules/budget/bot-api/api.ts); its own wrapper for the larger body a
// photo needs, like POST receipt. Budget itself is only read (getTransaction).
// Errors: 404 gone (the expense was deleted), 400 invalid_input.

const warrantyBotRoute = internalApi({
  name: "budget-bot api",
  secretEnv: "BOT_EXPENSES_API_SECRET",
  headers: BUDGET_BOT_SIGNATURE_HEADERS,
  maxBodyBytes: MAX_IMAGE_BASE64 + 64 * 1024,
})

const addInput = z.object({
  transactionId: z.uuid(),
  /** What the receipt said was bought ("vacuum cleaner"); else the expense's note. */
  name: z.string().trim().max(200).optional(),
  shop: z.string().trim().max(200).optional(),
  /** The receipt's own amount and currency (an expense in EUR saved into a CZK account keeps 12.00 EUR here). */
  price: z
    .object({
      minor: z.number().int().min(0).max(100_000_000_000),
      currency: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{3}$/),
    })
    .nullable()
    .optional(),
  /** The receipt photo, base64; omitted when the bot no longer has it (it restarted). */
  image: z.string().min(16).max(MAX_IMAGE_BASE64).optional(),
})

export type BotWarrantyAdded = {
  id: string
  name: string
  /** False when this expense already had a purchase (a second tap). */
  created: boolean
  endsOn: string
  /** "22 Dec 2028". */
  endsLabel: string
  months: number | null
  /** The photo was kept as the receipt. */
  photoSaved: boolean
  /** Why the photo wasn't kept (the purchase was still added). */
  photoError: string | null
  url: string
}

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

export const warrantyPOST = warrantyBotRoute(async ({ body }): Promise<BotWarrantyAdded> => {
  const input = parseInput(addInput, body)
  if (!(await hasModule("warranties"))) throw new InternalApiError(404, "gone", "Warranties aren't available.")
  const url = (id: string) => `${baseUrl()}/app/warranties/${id}`

  const [existing] = await asViewer((tx) =>
    tx
      .select({ id: warrantiesItems.id, name: warrantiesItems.name, endsOn: warrantiesItems.endsOn, months: warrantiesItems.warrantyMonths })
      .from(warrantiesItems)
      .where(eq(warrantiesItems.budgetTransactionId, input.transactionId))
      .limit(1),
  )
  if (existing) {
    const { id, name, endsOn, months } = existing
    return { id, name, created: false, endsOn, endsLabel: formatDate(endsOn), months, photoSaved: false, photoError: null, url: url(id) }
  }

  const transaction = await transactionOf(input.transactionId)
  if (!transaction) throw new InternalApiError(404, "gone", "That expense isn't in Budget anymore.")
  const name = purchaseName(input.name, transaction.note, input.shop)
  const shop = (input.shop ?? "").slice(0, 120)

  let file: { id: string } | null = null
  let photoError: string | null = null
  if (input.image) {
    const bytes = new Uint8Array(Buffer.from(input.image, "base64"))
    const mime = imageMime(bytes)
    try {
      if (!mime) throw new FilesError("That photo isn't a JPEG, PNG, WebP or GIF.")
      const ext = mime.split("/")[1] === "jpeg" ? "jpg" : mime.split("/")[1]
      file = await saveBytes({ name: `Receipt ${name} ${transaction.occurredOn}.${ext}`, bytes, mime, description: `Receipt for ${name}${shop ? ` from ${shop}` : ""}.` })
    } catch (error) {
      if (!(error instanceof StorageNotConfiguredError || error instanceof FilesError)) console.error("budget-bot api: warranty photo failed", error)
      photoError = error instanceof StorageNotConfiguredError || error instanceof FilesError ? error.message : "The photo couldn't be saved in Files."
    }
  }

  try {
    const item = await createItem({
      name,
      shop,
      purchasedOn: transaction.occurredOn,
      price: input.price ?? { minor: transaction.amountMinor, currency: transaction.currency },
      period: { kind: "months", months: DEFAULT_MONTHS },
      serialNumber: "",
      notes: "",
      budgetTransactionId: transaction.id,
      files: file ? [{ fileId: file.id, kind: "receipt" }] : [],
    })
    return {
      id: item.id,
      name: item.name,
      created: true,
      endsOn: item.endsOn,
      endsLabel: formatDate(item.endsOn),
      months: item.warrantyMonths,
      photoSaved: Boolean(file),
      photoError,
      url: url(item.id),
    }
  } catch (error) {
    if (error instanceof WarrantyInputError) throw new InternalApiError(400, "invalid_input", error.message)
    throw error
  }
})
