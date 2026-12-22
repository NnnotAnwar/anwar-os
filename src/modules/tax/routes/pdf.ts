import type { NextRequest } from "next/server"
import { getViewer } from "@/core/auth"
import { actions } from "../actions"
import { renderTaxPdf, taxPdfName } from "../lib/pdf"
import { MAX_YEAR, MIN_YEAR } from "../schema"

/**
 * GET /app/tax/<year>/pdf[?inline=1]: the tax year's checklist, deadlines and
 * Budget totals as a PDF for an advisor, made on the fly for the signed-in
 * owner. Never cached, never public.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/app/tax/[year]/pdf">) {
  const viewer = await getViewer()
  if (!viewer) return new Response("Sign in to download it.", { status: 401 })
  if (viewer.role !== "owner") return new Response("Not found.", { status: 404 })
  const raw = (await ctx.params).year
  const year = Number(raw)
  if (!/^\d{4}$/.test(raw) || year < MIN_YEAR || year > MAX_YEAR) return new Response("Use a year like 2026.", { status: 400 })

  const detail = await actions.getYear.handler({ year })
  if (!detail) return new Response("Start that tax year first.", { status: 404 })
  const money = await actions.money.handler({ year }).catch((error) => {
    console.error("tax pdf: budget summary failed", error)
    return null
  })
  const bytes = await renderTaxPdf({ detail, money, timezone: viewer.timezone })
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${request.nextUrl.searchParams.get("inline") === "1" ? "inline" : "attachment"}; filename="${taxPdfName(year)}"`,
      "Cache-Control": "private, no-store",
    },
  })
}
