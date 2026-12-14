import { toolMetadata } from "@/modules/tools/catalog"
import { ToolPage } from "@/modules/tools/routes/tool"

export const metadata = toolMetadata("password-generator")

export default function PasswordGeneratorPage() {
  return <ToolPage slug="password-generator" base="/app/tools" />
}
