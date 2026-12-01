import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Remult, SqlDatabase, dbNamesOf } from '../../core'
import type { ClassType } from '../../core/classType'
import { shouldCreateEntity } from '../../core/src/filter/filter-consumer-bridge-to-sql-request.js'
import {
  MssqlDataProvider,
  MssqlSchemaBuilder,
  createMssqlDataProvider,
} from '../../core/sqlserver'
import { allDbTests } from './shared-tests'
import { SqlDbTests } from './shared-tests/sql-db-tests'
import { sqlServerTests } from './shared-tests/sql-server-tests'

MssqlSchemaBuilder.logToConsole = false

describe.skipIf(!process.env['TESTS_SQL_SERVER'])('Native Sql Server', () => {
  let db: SqlDatabase
  let remult: Remult
  beforeAll(async () => {
    db = await createMssqlDataProvider({
      server: '127.0.0.1',
      database: 'test2',
      user: 'sa',
      password: 'MASTERKEY',
      options: {
        enableArithAbort: true,
        encrypt: false,
        trustServerCertificate: true,
      },
    })
  })
  afterAll(() => db?.end())
  beforeEach(() => {
    remult = new Remult(db)
  })

  async function createEntity(entity: ClassType<any>) {
    const repo = remult.repo(entity)
    const e = await dbNamesOf(repo.metadata, db.wrapIdentifier)
    if (shouldCreateEntity(repo.metadata, e))
      await db.execute('drop table if exists ' + e.$entityName)
    await db.ensureSchema([repo.metadata])
    return repo
  }
  const props = {
    getDb: () => db,
    getRemult: () => remult,
    createEntity,
  }
  allDbTests(props)
  SqlDbTests(props)
  sqlServerTests(props)

  it('getDb returns the mssql object, the transaction inside a transaction', async () => {
    const pool = MssqlDataProvider.getDb(db)
    expect((await pool.request().query('select 1 as a')).recordset).toEqual([
      { a: 1 },
    ])
    await db._getSourceSql().transaction(async (x) => {
      const inTx = MssqlDataProvider.getDb(new SqlDatabase(x))
      expect(inTx).not.toBe(pool)
      expect(
        (await inTx.request().query('select @@trancount as c')).recordset,
      ).toEqual([{ c: 1 }])
    })
  })
  it('runs parallel queries inside a transaction', async () => {
    await db.transaction(async (tx) => {
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map((i) => tx.execute('select ' + i + ' as a')),
      )
      expect(results.map((r) => r.rows[0].a)).toEqual([1, 2, 3, 4, 5])
    })
  })
  it('a failed query inside a transaction does not block the next ones', async () => {
    await db.transaction(async (tx) => {
      const [failed, next] = await Promise.allSettled([
        tx.execute('select * from no_such_table'),
        tx.execute('select 2 as a'),
      ])
      expect(failed.status).toBe('rejected')
      expect(next.status === 'fulfilled' && next.value.rows[0].a).toBe(2)
    })
  })
})
