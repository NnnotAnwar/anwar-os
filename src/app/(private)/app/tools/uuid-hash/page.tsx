import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("uuid-hash")

export default function UuidHashPage() {
  return <ToolPage slug="uuid-hash" base="/app/tools" />
}
