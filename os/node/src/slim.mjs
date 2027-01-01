// The slim copy of the account that SwarmOS keeps before an update (os/files/usr/lib/swarmos/snapshot), and putting it back.
import fs from 'node:fs'
import { TABLES } from './storage.mjs'

/** A store larger than this is left out: that is where the pictures and films of other people are. */
const LARGE = 100_000_000
const STORES = 'id, database, name, path, generator, indexes', RECORDS = 'key, found, value'

/** Attaches `file` as "slim" for the time of `work`. */
function beside(sql, file, work) {
  sql.prepare('ATTACH ? AS slim').run(file)
  try {
    sql.exec('BEGIN')
    const gave = work()
    sql.exec('COMMIT')
    return gave
  } finally {
    if (sql.isTransaction) sql.exec('ROLLBACK')
    sql.exec('DETACH slim')
  }
}

/** Writes everything but the large stores to `file`, which says which ones those are. */
export function copySlim({ sql }, file, { large = LARGE } = {}) {
  const half = `${file}.new`
  fs.rmSync(half, { force: true })
  fs.closeSync(fs.openSync(half, 'w', 0o600))
  beside(sql, half, () => {
    sql.exec(TABLES.replaceAll('IF NOT EXISTS ', 'slim.'))
    sql.exec('CREATE TABLE slim.left_out (id INTEGER PRIMARY KEY)')
    sql.prepare('INSERT INTO slim.left_out SELECT store FROM main.records GROUP BY store HAVING sum(length(value)) > ?').run(large)
    sql.exec(`INSERT INTO slim.databases SELECT * FROM main.databases;
      INSERT INTO slim.local SELECT * FROM main.local;
      INSERT INTO slim.stores (${STORES}) SELECT ${STORES} FROM main.stores;
      INSERT INTO slim.records (store, ${RECORDS}) SELECT store, ${RECORDS} FROM main.records WHERE store NOT IN (SELECT id FROM slim.left_out)`)
  })
  fs.renameSync(half, file)
}

/** Makes the storage what it was in the copy. What the copy left out stays as it is now. All of it happens, or nothing. */
export function putBack({ sql }, file) {
  if (!fs.existsSync(file)) throw new Error('There is no such copy')
  beside(sql, file, () => {
    sql.exec(`CREATE TEMP TABLE stays AS SELECT main.stores.id FROM main.stores JOIN slim.stores AS old USING (database, name) WHERE old.id IN (SELECT id FROM slim.left_out);
      DELETE FROM main.records WHERE store NOT IN (SELECT id FROM stays);
      DELETE FROM main.stores WHERE id NOT IN (SELECT id FROM stays);
      DELETE FROM main.databases; INSERT INTO main.databases SELECT * FROM slim.databases;
      DELETE FROM main.local; INSERT INTO main.local SELECT * FROM slim.local`)
    // The numbers of its stores may be taken here.
    const { more } = sql.prepare("SELECT max(coalesce((SELECT max(id) FROM main.stores), 0), coalesce((SELECT seq FROM main.sqlite_sequence WHERE name = 'stores'), 0)) AS more").get()
    sql.prepare(`INSERT INTO main.stores (${STORES}) SELECT id + ?, database, name, path, generator, indexes FROM slim.stores AS old
      WHERE NOT EXISTS (SELECT 1 FROM main.stores AS new WHERE new.database = old.database AND new.name = old.name)`).run(more)
    sql.prepare(`INSERT INTO main.records (store, ${RECORDS}) SELECT store + ?, ${RECORDS} FROM slim.records`).run(more)
    sql.exec('DROP TABLE temp.stays')
  })
}
