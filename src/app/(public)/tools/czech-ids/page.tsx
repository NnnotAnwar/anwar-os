import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("czech-ids", "/tools")

export default function CzechIdCheckerPage() {
  return <ToolPage slug="czech-ids" base="/tools" />
}
