import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("background-remover", "/tools")

export default function BackgroundRemoverPage() {
  return <ToolPage slug="background-remover" base="/tools" />
}
