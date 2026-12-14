import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("sql-formatter", "/tools")

export default function SqlFormatterPage() {
  return <ToolPage slug="sql-formatter" base="/tools" />
}
