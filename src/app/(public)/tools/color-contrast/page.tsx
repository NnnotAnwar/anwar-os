import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("color-contrast", "/tools")

export default function ColorContrastPage() {
  return <ToolPage slug="color-contrast" base="/tools" />
}
