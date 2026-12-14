import { requireViewer } from "@/core/auth"
import { ToolsIndex } from "@/modules/tools/routes"

export const metadata = {
  title: "Tools",
  description: "Calculators, converters and generators.",
}

export default async function ToolsPage() {
  const viewer = await requireViewer()
  return <ToolsIndex base="/app/tools" includePrivate={viewer.role === "owner"} />
}
