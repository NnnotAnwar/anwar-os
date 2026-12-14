import { pageMetadata } from "@/lib/site"
import { ToolsIndex } from "@/modules/tools/routes"

export const metadata = pageMetadata({
  title: "Tools",
  description: "Free tools: calculators, Czech net pay, currencies, passwords, citations, PDF and image converters. Nothing you enter leaves the page.",
  path: "/tools",
})

export default function ToolsPage() {
  return <ToolsIndex base="/tools" />
}
