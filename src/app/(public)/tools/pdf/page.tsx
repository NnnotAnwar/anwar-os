import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("pdf", "/tools")

export default function PdfToolsPage() {
  return <ToolPage slug="pdf" base="/tools" />
}
