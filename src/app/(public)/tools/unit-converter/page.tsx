import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("unit-converter", "/tools")

export default function UnitConverterPage() {
  return <ToolPage slug="unit-converter" base="/tools" />
}
