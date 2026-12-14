import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("cron")

export default function CronExplainerPage() {
  return <ToolPage slug="cron" base="/app/tools" />
}
