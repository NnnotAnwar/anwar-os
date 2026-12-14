import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("image-converter", "/tools")

export default function ImageConverterPage() {
  return <ToolPage slug="image-converter" base="/tools" />
}
