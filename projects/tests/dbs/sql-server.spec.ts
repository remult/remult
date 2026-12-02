import { describe } from 'vitest'
import * as Knex from 'knex'
import { knexTests } from './shared-tests/test-knex'
import { sqlServerTests } from './shared-tests/sql-server-tests'

describe.skipIf(!process.env['TESTS_SQL_SERVER'])('Knex Sql Server', () => {
  knexTests(
    Knex.default({
      client: 'mssql',
      //  debug: true,
      connection: {
        server: '127.0.0.1',
        database: 'test2',
        user: 'sa',
        password: 'MASTERKEY',
        options: {
          enableArithAbort: true,
          encrypt: false,
          // instanceName: 'sqlexpress',
        },
      },
    }),
    sqlServerTests,
  )
})
