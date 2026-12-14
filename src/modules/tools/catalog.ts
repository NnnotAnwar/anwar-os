import type { Metadata } from "next"
import { ArrowsLeftRight, Calculator, Clock, Database, FilePdf, FileSvg, HandCoins, Hash, IdentificationCard, ImageSquareSwap, Island, Money, Palette, Password, Quotes, Ruler, Sigma, TextT, UserFocus, type AppIcon } from "@/components/icons"
import { pageMetadata } from "@/lib/site"

export type ToolInfo = {
  slug: string
  title: string
  description: string
  icon: AppIcon
  /** Only in the app, for the owner: no public page, not in the sitemap or the site's list. */
  private?: true
}

/** Every calculator, in display order. Slugs are route segments under /tools and /app/tools. */
export const TOOLS = [
  {
    slug: "calculator",
    title: "Calculator",
    description: "Arithmetic with parentheses and percent. Type it or tap it.",
    icon: Calculator,
  },
  {
    slug: "statistics",
    title: "Statistics",
    description: "Paste a list of numbers for mean, median, standard deviation, percentiles and a histogram.",
    icon: Sigma,
  },
  {
    slug: "czech-net-salary",
    title: "Czech net salary",
    description: "Gross to net pay in Czechia for 2026: a full-time job (HPP), DPP or DPČ, with tax credits and insurance.",
    icon: Money,
  },
  {
    slug: "currency-converter",
    title: "Currency converter",
    description: "Convert between the koruna and 150+ currencies at the Czech National Bank's official rates.",
    icon: ArrowsLeftRight,
  },
  {
    slug: "password-generator",
    title: "Password generator",
    description: "Strong passwords and easy-to-type passphrases, made on your device, with a strength check.",
    icon: Password,
  },
  {
    slug: "cron",
    title: "Cron explainer",
    description: "Paste a cron expression to read it in plain words and see the next times it runs.",
    icon: Clock,
  },
  {
    slug: "citation",
    title: "ISO 690 citations",
    description: "Format references for a thesis in ČSN ISO 690 (and APA): books, articles, web pages and theses.",
    icon: Quotes,
  },
  {
    slug: "pdf",
    title: "PDF tools",
    description: "Merge, split, reorder and rotate PDF pages in your browser. Nothing is uploaded.",
    icon: FilePdf,
  },
  {
    slug: "image-converter",
    title: "Image converter",
    description: "Resize and convert photos to JPEG, WebP, AVIF or PNG in your browser. Nothing is uploaded.",
    icon: ImageSquareSwap,
  },
  {
    slug: "vacation-planner",
    title: "Vacation planner",
    description: "Czech public holidays and the best days to take off for the longest breaks.",
    icon: Island,
  },
  {
    slug: "ocr",
    title: "Text from photo",
    description: "Copy the text out of a photo or scan in English, Czech, Russian or Kazakh, recognised on your device.",
    icon: TextT,
  },
  {
    slug: "czech-ids",
    title: "Czech ID checker",
    description: "Check an IČO and look the company up in ARES, read a rodné číslo, or turn a Czech account number into an IBAN.",
    icon: IdentificationCard,
  },
  {
    slug: "uuid-hash",
    title: "UUID & hash",
    description: "Generate UUIDs and ULIDs, and hash text or files with SHA-256, MD5 and more.",
    icon: Hash,
  },
  {
    slug: "sql-formatter",
    title: "SQL formatter",
    description: "Tidy up SQL for PostgreSQL, MySQL, SQLite and other dialects.",
    icon: Database,
  },
  {
    slug: "color-contrast",
    title: "Color contrast",
    description: "Convert colors between HEX, RGB, HSL and OKLCH and check WCAG contrast for text.",
    icon: Palette,
  },
  {
    slug: "svg-optimizer",
    title: "SVG optimizer",
    description: "Shrink SVG files with SVGO, compare before and after, then copy or download.",
    icon: FileSvg,
  },
  {
    slug: "unit-converter",
    title: "Unit converter",
    description: "Convert units for the lab and everyday life, with significant figures.",
    icon: Ruler,
  },
  {
    slug: "background-remover",
    title: "Background remover",
    description: "Cut the background out of a portrait for a CV photo, on your device.",
    icon: UserFocus,
  },
  {
    slug: "tips",
    title: "Tips split",
    description: "Split a shift's tips by hours worked, rounded to whole crowns.",
    icon: HandCoins,
    private: true,
  },
] as const satisfies readonly ToolInfo[]

export type ToolSlug = (typeof TOOLS)[number]["slug"]

const isPublic = (tool: ToolInfo) => !tool.private

/** The tools on the public site (/tools, the sitemap, the analytics beacon). */
export const PUBLIC_TOOLS: readonly ToolInfo[] = TOOLS.filter(isPublic)

/** The tools listed for a viewer: private ones only for the owner. */
export function visibleTools(includePrivate: boolean): readonly ToolInfo[] {
  return includePrivate ? TOOLS : PUBLIC_TOOLS
}

export function toolInfo(slug: ToolSlug): ToolInfo {
  return TOOLS.find((t) => t.slug === slug)!
}

/** Page metadata for a calculator route; the public copy also gets its canonical URL and social fields. */
export function toolMetadata(slug: ToolSlug, base?: "/tools"): Metadata {
  const { title, description } = toolInfo(slug)
  return base ? pageMetadata({ title, description, path: `${base}/${slug}` }) : { title, description }
}
