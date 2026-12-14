import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("currency-converter", "/tools")

export default function CurrencyConverterPage() {
  return <ToolPage slug="currency-converter" base="/tools" />
}
