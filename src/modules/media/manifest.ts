import { Books, CheckCircle, Globe, Hourglass } from "@/components/icons"
import { defineModule } from "@/core/module"

// Books & films: one list of what the owner reads and watches (books, films,
// series), with ratings, notes and a yearly tally. Private; what's in progress
// shows on the public /now page unless hidden (app.now_media()).
export const media = defineModule({
  id: "media",
  name: "Books & films",
  description: "What you read and watch: books, films and series, with ratings, notes and a yearly count.",
  icon: Books,
  nav: [{ label: "Books & films", href: "/app/media" }],
  tagline: "Read, watched, next",
  badge: () => import("./badge").then((b) => b.badge),
  shortcuts: [
    { label: "Want to read or watch", href: "/app/media?view=want", icon: Hourglass },
    { label: "Done", href: "/app/media?view=done", icon: CheckCircle },
    { label: "Open /now", href: "/now", icon: Globe, hint: "What's in progress shows there" },
  ],
  access: { demoable: false, public: false },
  create: { label: "New book or film", href: "/app/media/new" },
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
