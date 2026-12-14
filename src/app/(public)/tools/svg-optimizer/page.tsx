import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("svg-optimizer", "/tools")

export default function SvgOptimizerPage() {
  return <ToolPage slug="svg-optimizer" base="/tools" />
}
