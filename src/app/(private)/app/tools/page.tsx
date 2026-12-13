import { ToolsIndex } from "@/modules/tools/routes"

export const metadata = {
  title: "Tools",
  description: "Calculators for arithmetic and statistics.",
}

export default function ToolsPage() {
  return <ToolsIndex base="/app/tools" />
}
