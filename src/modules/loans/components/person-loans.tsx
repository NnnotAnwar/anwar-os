import Link from "next/link"
import { Handshake, Plus } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { hasModule } from "@/core/module-actions"
import { actions } from "../actions"
import { balanceSentence } from "../lib/totals"
import { LoanRow } from "./loan-row"

/**
 * "Lent / borrowed" on a People person's page: what's still out with them and
 * the money between you. Nothing when there's nothing out (or no loans
 * module), so People's page stays as it was.
 */
export async function PersonLoans({ personId }: { personId: string }) {
  if (!(await hasModule("loans"))) return null
  const { open, balances } = await actions.forPerson.handler({ personId })
  if (!open.length) return null
  return (
    <section aria-labelledby="person-loans" className="glass grid gap-3 rounded-xl p-4 md:p-6">
      <h2 id="person-loans" className="text-card-title flex items-center gap-2">
        <Handshake className="size-4 text-text-accent" />
        Lent / borrowed
        <span className="text-meta text-muted-foreground tabular-nums">{open.length}</span>
      </h2>
      {balances.length > 0 && (
        <ul className="motion-list grid gap-0.5">
          {balances.map((b) => (
            <li key={b.currency} className="text-body-strong tabular-nums">
              {balanceSentence(b)}
            </li>
          ))}
        </ul>
      )}
      <ul className="motion-list grid gap-2">
        {open.map((loan) => (
          <LoanRow key={loan.id} loan={loan} showWho={false} />
        ))}
      </ul>
      <div>
        <Link
          href={`/app/loans/new?person=${personId}`}
          transitionTypes={NAV_FORWARD}
          className="text-small -ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
        >
          <Plus className="size-4" />
          Lend or borrow
        </Link>
      </div>
    </section>
  )
}
