import { Bed, MapPin, NotebookPen, Train, type AppIcon } from "@/components/icons"
import type { TripItemKind } from "../schema"

const ICONS: Record<TripItemKind, AppIcon> = {
  transport: Train,
  stay: Bed,
  activity: MapPin,
  other: NotebookPen,
}

export function KindIcon({ kind, className }: { kind: TripItemKind; className?: string }) {
  const Icon = ICONS[kind]
  return <Icon className={className} />
}
