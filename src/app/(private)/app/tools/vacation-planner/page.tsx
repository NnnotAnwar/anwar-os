import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("vacation-planner")

export default function VacationPlannerPage() {
  return <ToolPage slug="vacation-planner" base="/app/tools" />
}
