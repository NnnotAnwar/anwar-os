import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("ocr", "/tools")

export default function OcrToolPage() {
  return <ToolPage slug="ocr" base="/tools" />
}
