import Link from "next/link"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

// Without its own title the tab kept the app layout's "Today". (The docs only
// promise metadata on the root not-found, but Next reads it from the nearest one.)
export const metadata = { title: "Not found" }

export default function AppNotFound() {
  return (
    <div className="mx-auto grid w-full max-w-xl justify-items-start gap-4 py-12">
      <p className="text-eyebrow text-muted-foreground">Not found</p>
      <h1 className="font-display text-2xl font-semibold tracking-tight">Nothing lives at this address</h1>
      <p className="text-muted-foreground">
        It may have been deleted, or the link is incomplete.{" "}
        <span className="max-md:hidden">Search with ⌘K to find what you were after.</span>
        <span className="md:hidden">Tap the search icon at the top to find what you were after.</span>
      </p>
      <div className="flex gap-2">
        <Link href="/app" className={cn(buttonVariants(), "max-md:h-11")}>
          Go to Today
        </Link>
        <Link href="/app/notes" className={cn(buttonVariants({ variant: "outline" }), "max-md:h-11")}>
          Open Notes
        </Link>
      </div>
    </div>
  )
}
