// How a departure looks: the kind of vehicle (from the GTFS route type Golemio
// sends), its emoji for osbot, and the line badge's colours. Pure.

export const modes = ["tram", "metro", "train", "bus", "trolleybus", "ferry", "funicular", "other"] as const
export type Mode = (typeof modes)[number]

/** GTFS route_type → mode: 0 tram, 1 metro, 2 train, 3 bus, 4 ferry, 7 funicular, 11 trolleybus. */
export function modeOf(routeType: number | null | undefined): Mode {
  switch (routeType) {
    case 0:
      return "tram"
    case 1:
      return "metro"
    case 2:
      return "train"
    case 3:
      return "bus"
    case 4:
      return "ferry"
    case 7:
      return "funicular"
    case 11:
      return "trolleybus"
    default:
      return "other"
  }
}

export const modeLabels: Record<Mode, string> = {
  tram: "Tram",
  metro: "Metro",
  train: "Train",
  bus: "Bus",
  trolleybus: "Trolleybus",
  ferry: "Ferry",
  funicular: "Funicular",
  other: "Line",
}

export const modeEmoji: Record<Mode, string> = {
  tram: "🚋",
  metro: "🚇",
  train: "🚆",
  bus: "🚌",
  trolleybus: "🚎",
  ferry: "⛴",
  funicular: "🚞",
  other: "🚏",
}

/**
 * The badge's background and text, after PID's own colours: metro A green,
 * B yellow, C red; trams burgundy, buses blue, night lines black. Solid
 * colours with enough contrast in both themes (B's yellow takes dark text).
 */
export function badgeColors(mode: Mode, line: string, night = false): string {
  if (mode === "metro") {
    const letter = line.trim().toUpperCase()
    if (letter === "A") return "bg-[#00a562] text-white"
    if (letter === "B") return "bg-[#f8b322] text-[#1a1a1a]"
    if (letter === "C") return "bg-[#cf003d] text-white"
    return "bg-[#4b5563] text-white"
  }
  if (night) return "bg-[#111827] text-white ring-1 ring-white/25"
  switch (mode) {
    case "tram":
      return "bg-[#7a0603] text-white"
    case "bus":
      return "bg-[#007da8] text-white"
    case "trolleybus":
      return "bg-[#0e7c86] text-white"
    case "train":
      return "bg-[#25408f] text-white"
    case "ferry":
      return "bg-[#0369a1] text-white"
    case "funicular":
      return "bg-[#8a4b16] text-white"
    default:
      return "bg-[#4b5563] text-white"
  }
}
