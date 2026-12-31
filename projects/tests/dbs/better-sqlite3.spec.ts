import { it, describe, expect, beforeEach } from 'vitest'
import { Entity, Fields, Remult, SqlDatabase, describeClass } from '../../core'

import { BetterSqlite3DataProvider } from '../../core/remult-better-sqlite3.js'

import { SqlDbTests } from './shared-tests/sql-db-tests.js'
import type { DbTestProps } from './shared-tests/db-tests-props.js'
import Database from 'better-sqlite3'
import { allDbTests } from './shared-tests/index.js'

describe('better-sqlite3', () => {
  let db: SqlDatabase
  let remult: Remult
  beforeEach(async () => {
    db = new SqlDatabase(
      new BetterSqlite3DataProvider(new Database(':memory:')),
    )
    remult = new Remult(db)
  })
  const props: DbTestProps = {
    getDb() {
      return db
    },
    getRemult() {
      return remult
    },
    createEntity: async (entity) => {
      const repo = remult.repo(entity)
      await db.ensureSchema([repo.metadata])
      return repo
    },
  }
  allDbTests(props)
  SqlDbTests({ ...props })
  it('unset not null json field reads back as undefined', async () => {
    const e = class {
      id = 0
      value: any
    }
    describeClass(e, Entity('testJsonNotNullUnset'), {
      id: Fields.integer(),
      value: Fields.json({ allowNull: false }),
    })
    const r = await props.createEntity(e)
    await r.insert({ id: 1 })
    // The column is `json default 0 not null`, so the row holds a 0.
    expect(
      (await db.execute('select value from testJsonNotNullUnset')).rows,
    ).toEqual([{ value: 0 }])
    expect((await r.findId(1))!.value).toBeUndefined()
  })
  it('start works', async () => {
    await db.execute('create table x (id int)')
    await db.execute('insert into x values (1)')
    const r = await db.execute('select * from x')
    expect(r.rows).toMatchInlineSnapshot(`
      [
        {
          "id": 1,
        },
      ]
    `)
    const c = db.createCommand()
    expect((await c.execute(`select * from x where id=${c.param(1)}`)).rows)
      .toMatchInlineSnapshot(`
      [
        {
          "id": 1,
        },
      ]
    `)
  })
})
