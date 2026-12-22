import { MapPin, Tram } from "@/components/icons"
import { defineModule } from "@/core/module"

// Prague public transport (PID) departures from Golemio, Prague's open data:
// the owner's saved stops on Today (live, refreshed every 30 s), a page to
// manage them and see full boards, /bus in osbot and a line in the morning
// brief. Needs GOLEMIO_API_KEY (lib/config.ts); without it everything says
// so and the Today tile hides. Private to the owner: no public page, no
// sitemap entry, nothing in osbot's inline mode, not for demo or registered users.
export const transport = defineModule({
  id: "transport",
  name: "Transport",
  description: "Next trams, buses and metro from your saved Prague stops, in real time (PID, Golemio).",
  icon: Tram,
  nav: [{ label: "Transport", href: "/app/transport" }],
  tagline: "Next tram, live",
  shortcuts: [{ label: "Add a stop", href: "/app/transport#add", icon: MapPin, hint: "Search any PID stop" }],
  access: { demoable: false, public: false },
  widgets: [
    {
      id: "departures",
      title: "Departures",
      load: () => import("./widgets/transport-widget").then((m) => m.TransportToday),
    },
  ],
  actions: () => import("./actions").then((m) => m.actions),
})
