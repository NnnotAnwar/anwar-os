import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("czech-net-salary", "/tools")

export default function NetSalaryPage() {
  return <ToolPage slug="czech-net-salary" base="/tools" />
}
