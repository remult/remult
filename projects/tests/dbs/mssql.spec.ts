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
})
