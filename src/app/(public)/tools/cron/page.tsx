import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("cron", "/tools")

export default function CronExplainerPage() {
  return <ToolPage slug="cron" base="/tools" />
}
