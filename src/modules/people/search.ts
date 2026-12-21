import "server-only"
import type { SearchProvider } from "@/core/module"
import { actions } from "./actions"
import { birthdayWhen, formatBirthday } from "./lib/birthdays"
import { lastTalkedLabel } from "./lib/cadence"

/** People whose name, tags, notes or contacts contain the query: tags, birthday and the last talk. Owner only (RLS). */
export const search: SearchProvider = async (query, limit) => {
  const { people } = await actions.list.handler({ query, limit })
  return people.map((person) => ({
    id: person.id,
    title: person.name,
    meta: [
      person.tags.length ? person.tags.join(", ") : null,
      person.birthday && person.nextBirthday
        ? person.nextBirthday.daysLeft <= 30
          ? `🎂 ${birthdayWhen(person.nextBirthday.daysLeft)}`
          : `🎂 ${formatBirthday({ ...person.birthday, year: null })}`
        : null,
      person.lastTalkedOn ? lastTalkedLabel(person.contact.daysSince) : null,
    ].filter((m) => m !== null),
    href: `/app/people/${person.id}`,
  }))
}
