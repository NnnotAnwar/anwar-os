import { notFound } from "next/navigation"

// The title streams in after the 404 renders; without its own it falls back to the layout's "Today".
export const metadata = { title: "Not found" }

// Unmatched /app/* URLs get the app's own 404 inside the shell (../not-found.tsx)
// instead of Next's bare default page.
export default function MissingAppPage(): never {
  notFound()
}
