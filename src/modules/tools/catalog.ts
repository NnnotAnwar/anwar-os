import type { Metadata } from "next"
import { Calculator, Sigma, type AppIcon } from "@/components/icons"
import { pageMetadata } from "@/lib/site"

export type ToolInfo = {
  slug: string
  title: string
  description: string
  icon: AppIcon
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
] as const satisfies readonly ToolInfo[]

export type ToolSlug = (typeof TOOLS)[number]["slug"]

export function toolInfo(slug: ToolSlug): ToolInfo {
  return TOOLS.find((t) => t.slug === slug)!
}

/** Page metadata for a calculator route; the public copy also gets its canonical URL and social fields. */
export function toolMetadata(slug: ToolSlug, base?: "/tools"): Metadata {
  const { title, description } = toolInfo(slug)
  return base ? pageMetadata({ title, description, path: `${base}/${slug}` }) : { title, description }
}
