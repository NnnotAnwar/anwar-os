// The ops tests act as the real site owner when there is one (alerts belong to
// app.site_owner_id()). That owner's own restore drills and files check would
// add alerts the tests don't expect: an old drill in a dev database, or, in the
// monthly restore drill, everything in the restored production copy. So for
// the length of a test file they're moved to a parking user, and moved back
// after. Nothing is deleted.
import { randomBytes } from "node:crypto"
import type postgres from "postgres"

const TABLES = ["ops_restore_drills", "ops_files_check"] as const

export async function parkOwnerState(admin: postgres.Sql, owner: string) {
  const parking = `test-parked-${randomBytes(4).toString("hex")}`
  await admin`insert into auth."user" (id, name, email, email_verified) values (${parking}, 'Parked', ${`${parking}@test.local`}, true)`
  for (const table of TABLES) await admin`update ${admin(table)} set owner_id = ${parking} where owner_id = ${owner}`
  return async function unpark() {
    for (const table of TABLES) {
      await admin`delete from ${admin(table)} where owner_id = ${owner}`
      await admin`update ${admin(table)} set owner_id = ${owner} where owner_id = ${parking}`
    }
    await admin`delete from auth."user" where id = ${parking}`
  }
}
