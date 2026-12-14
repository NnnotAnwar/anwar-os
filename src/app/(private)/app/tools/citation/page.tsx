import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("citation")

export default function CitationFormatterPage() {
  return <ToolPage slug="citation" base="/app/tools" />
}
