import type { DatabaseSync } from 'node:sqlite'
import { defaultSettings, validateSettings, type BondSettings } from '../shared/bond'

// Older versions reject unknown keys in bond_settings. Store new switches in
// their own table while keeping one validated settings object in the app.
export function readSettings(db: DatabaseSync, person: string): BondSettings {
  const row = db.prepare('SELECT data FROM bond_settings WHERE person=?').get(person)
  const flags = db.prepare('SELECT names,pins FROM recall_options WHERE person=?').get(person)
  const base = row ? validateSettings(JSON.parse(String(row.data))) : { ...defaultSettings }
  return {
    ...base,
    ...(flags?.names ? { nameOnDemand: true } : {}),
    ...(flags?.pins ? { pinOnDemand: true } : {}),
  }
}

// Both the settings command and archive import own an enclosing transaction.
export function writeSettings(db: DatabaseSync, person: string, settings: BondSettings) {
  const { nameOnDemand, pinOnDemand, ...legacy } = settings
  db.prepare('INSERT OR REPLACE INTO bond_settings(person,data) VALUES(?,?)').run(
    person,
    JSON.stringify(legacy),
  )
  if (nameOnDemand || pinOnDemand) {
    db.prepare('INSERT OR REPLACE INTO recall_options(person,names,pins) VALUES(?,?,?)').run(
      person,
      Number(!!nameOnDemand),
      Number(!!pinOnDemand),
    )
  } else db.prepare('DELETE FROM recall_options WHERE person=?').run(person)
}
