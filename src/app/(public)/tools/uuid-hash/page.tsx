import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("uuid-hash", "/tools")

export default function UuidHashPage() {
  return <ToolPage slug="uuid-hash" base="/tools" />
}
