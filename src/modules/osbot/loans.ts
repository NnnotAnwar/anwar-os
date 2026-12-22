import "server-only"
import { hasModule } from "@/core/module-actions"
import { loansLine as line, type LoansLine } from "@/modules/loans/osbot"

// The Lent & borrowed line of the weekly review: "🤝 3 things lent out (1
// overdue)", and what's borrowed. Read through the loans module; runs inside
// actAs(owner).

export type { LoansLine }

/** What's out now; null without the module or when nothing is out. */
export async function loansLine(timezone: string, now = new Date()): Promise<LoansLine | null> {
  if (!(await hasModule("loans"))) return null
  return line(timezone, now)
}
