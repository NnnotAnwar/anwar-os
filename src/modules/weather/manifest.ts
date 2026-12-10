import { MapPin } from "@/components/icons"
import { defineModule } from "@/core/module"
import { WeatherIcon } from "./components/condition-icon"

// Weather from Open-Meteo (no key) for the owner's place, Prague until they
// pick another: a Today tile, a page with the hours and the next days, and a
// line in osbot's morning brief. Fetched and cached on the server (client.ts).
export const weather = defineModule({
  id: "weather",
  name: "Weather",
  description: "Today's weather where you are: now, high and low, when it'll rain, and the next few days.",
  icon: WeatherIcon,
  nav: [{ label: "Weather", href: "/app/weather" }],
  tagline: "Rain or shine",
  shortcuts: [{ label: "Change place", href: "/app/weather#place", icon: MapPin, hint: "Prague by default" }],
  access: { demoable: false, public: false },
  widgets: [
    {
      id: "today",
      title: "Weather",
      load: () => import("./widgets/weather-widget").then((m) => m.WeatherToday),
    },
  ],
  actions: () => import("./actions").then((m) => m.actions),
})
