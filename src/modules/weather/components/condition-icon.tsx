import type { ComponentType } from "react"
import type { IconProps } from "@phosphor-icons/react"
import * as P from "@phosphor-icons/react/ssr"
import type { AppIcon } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { ConditionIcon as Kind } from "../lib/forecast"

// Weather glyphs: Phosphor duotone (the SSR build, so Server and Client
// Components alike), tinted per sky so they read in light and dark.

const ICONS: Record<Kind, ComponentType<IconProps>> = {
  sun: P.Sun,
  moon: P.MoonStars,
  "cloud-sun": P.CloudSun,
  "cloud-moon": P.CloudMoon,
  cloud: P.Cloud,
  fog: P.CloudFog,
  rain: P.CloudRain,
  snow: P.CloudSnow,
  storm: P.CloudLightning,
}

const TINT: Record<Kind, string> = {
  sun: "text-amber-500 dark:text-amber-300",
  moon: "text-indigo-500 dark:text-indigo-300",
  "cloud-sun": "text-amber-500 dark:text-amber-300",
  "cloud-moon": "text-indigo-500 dark:text-indigo-300",
  cloud: "text-slate-500 dark:text-slate-300",
  fog: "text-slate-500 dark:text-slate-300",
  rain: "text-sky-600 dark:text-sky-300",
  snow: "text-cyan-600 dark:text-cyan-200",
  storm: "text-violet-600 dark:text-violet-300",
}

/** The sky's icon; `label` makes it speak (otherwise it's decoration next to a text label). */
export function ConditionIcon({ icon, label, className }: { icon: Kind; label?: string; className?: string }) {
  const Icon = ICONS[icon]
  return (
    <Icon
      weight="duotone"
      className={cn("shrink-0", TINT[icon], className)}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    />
  )
}

/** The module's icon in the shell (service card, sidebar). */
export const WeatherIcon: AppIcon = function WeatherIcon(props) {
  return <P.CloudSun weight="bold" aria-hidden={props["aria-label"] ? undefined : true} {...(props as IconProps)} />
}
