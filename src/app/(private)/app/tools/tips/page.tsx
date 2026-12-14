import { notFound } from "next/navigation"
import { requireViewer } from "@/core/auth"
import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("tips")

/** A private tool: only the owner, never a demo visitor. */
export default async function TipsPage() {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") notFound()
  return <ToolPage slug="tips" base="/app/tools" />
}
