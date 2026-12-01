import type { ConnectionPool, Request, Transaction } from 'mssql'
import { SqlDatabase } from '../src/data-providers/sql-database.js'
import type { EntityMetadata } from '../src/remult3/remult3.js'
import type { NativeNullSort } from '../src/sort.js'
import type {
  SqlCommand,
  SqlImplementation,
  SqlResult,
} from '../src/sql-command.js'
import type {
  CanBuildMigrations,
  MigrationBuilder,
  MigrationCode,
} from '../migrations/migration-types.js'
import type { DataProvider } from '../index.js'
import { remult as defaultRemult } from '../src/remult-proxy.js'
import { MssqlSchemaBuilder } from './schema-builder.js'

let mssqlModule: Promise<any> | undefined
function loadMssql(): Promise<any> {
  return (mssqlModule ??= import('mssql' as string).then((m) => m.default ?? m))
}

export class MssqlDataProvider
  implements SqlImplementation, CanBuildMigrations
{
  /**
   * The `mssql` object behind the data provider, for what remult doesn't cover (bulk insert, table valued parameters, streaming ...).
   * Within a transaction of the underlying `SqlImplementation` it is the `mssql` `Transaction`.
   */
  static getDb(dataProvider?: DataProvider): ConnectionPool | Transaction {
    const r = (dataProvider || defaultRemult.dataProvider) as SqlDatabase
    if (!r._getSourceSql) throw 'the data provider is not an SqlDatabase'
    const me = r._getSourceSql() as MssqlDataProvider
    if (!me.pool) throw 'the data provider is not a MssqlDataProvider'
    return me.pool
  }

  constructor(
    private pool: ConnectionPool,
    private isolationLevel?: number,
  ) {}

  // SQL Server caps a VALUES clause at 1000 rows; every row binds at least one parameter in practice.
  maxParametersInOneSqlStatement = 1000
  // `OUTPUT` can't be appended the way `returning` is, so written rows are read back by id.
  doesNotSupportReturningSyntax = true
  supportsJsonColumnType = false
  nativeNullSort: NativeNullSort = {
    order: { asc: 'NULLS FIRST', desc: 'NULLS LAST' },
    syntax: 'CASE WHEN',
  }
  getLimitSqlSyntax(limit: number, offset: number) {
    return ' offset ' + offset + ' rows fetch next ' + limit + ' rows only'
  }
  wrapIdentifier = (name: string) =>
    name
      .split('.')
      .map((part) =>
        part.startsWith('[') ? part : '[' + part.replace(/]/g, ']]') + ']',
      )
      .join('.')

  createCommand(): SqlCommand {
    return new MssqlCommand(this.pool)
  }
  async entityIsUsedForTheFirstTime(entity: EntityMetadata): Promise<void> {}
  async end() {
    await this.pool.close()
  }
  async ensureSchema(entities: EntityMetadata<any>[]): Promise<void> {
    await new MssqlSchemaBuilder(new SqlDatabase(this)).ensureSchema(entities)
  }
  provideMigrationBuilder(builder: MigrationCode): MigrationBuilder {
    const sb = new MssqlSchemaBuilder(new SqlDatabase(this))
    return {
      addColumn: async (meta, field) => {
        builder.addSql(await sb.getAddColumnScript(meta, field))
      },
      createTable: async (meta) => {
        builder.addSql(await sb.createTableScript(meta))
      },
    }
  }
  async transaction(
    action: (dataProvider: SqlImplementation) => Promise<void>,
  ) {
    const tx = this.pool.transaction()
    // mssql begins every transaction READ COMMITTED unless told otherwise, ignoring the tedious `options.isolationLevel` default.
    await tx.begin(this.isolationLevel)
    // A transaction holds one connection and rejects a request while another runs (EREQINPROG), so its queries take turns.
    let previous: Promise<unknown> = Promise.resolve()
    const oneAtATime = <T>(query: () => Promise<T>) => {
      const result = previous.then(query)
      previous = result.catch(() => {})
      return result
    }
    try {
      await action({
        createCommand: () => new MssqlCommand(tx, oneAtATime),
        entityIsUsedForTheFirstTime: this.entityIsUsedForTheFirstTime,
        transaction: () => {
          throw 'nested transactions not allowed'
        },
        getLimitSqlSyntax: this.getLimitSqlSyntax,
        supportsJsonColumnType: this.supportsJsonColumnType,
        doesNotSupportReturningSyntax: this.doesNotSupportReturningSyntax,
        maxParametersInOneSqlStatement: this.maxParametersInOneSqlStatement,
        nativeNullSort: this.nativeNullSort,
        wrapIdentifier: this.wrapIdentifier,
        end: async () => {},
        //@ts-ignore
        pool: tx,
      })
      await tx.commit()
    } catch (err) {
      try {
        await tx.rollback()
      } catch {}
      throw err
    }
  }
}

const insertStatement = /^\s*insert\s+into\s/i

class MssqlCommand implements SqlCommand {
  constructor(
    private source: { request(): Request },
    private run: <T>(query: () => Promise<T>) => Promise<T> = (query) =>
      query(),
  ) {}
  values: any[] = []
  addParameterAndReturnSqlToken(val: any) {
    return this.param(val)
  }
  param(val: any): string {
    if (Array.isArray(val)) val = JSON.stringify(val)
    this.values.push(val)
    return '@p' + (this.values.length - 1)
  }
  async execute(sql: string): Promise<SqlResult> {
    const request = this.source.request()
    let mssql: any
    for (let i = 0; i < this.values.length; i++) {
      const val = this.values[i]
      if (val instanceof Date) {
        mssql ??= await loadMssql()
        request.input('p' + i, mssql.DateTime2, val)
      } else if (typeof val === 'bigint') {
        mssql ??= await loadMssql()
        request.input('p' + i, mssql.BigInt, val)
      } else request.input('p' + i, val === undefined ? null : val)
    }
    const isInsert = insertStatement.test(sql)
    // Like the sqlite providers, an insert reports the last identity value, see `doesNotSupportReturningSyntax`.
    if (isInsert) sql += ';select cast(scope_identity() as float) as id'
    const r = await this.run(() => request.query(sql))
    if (isInsert) return new MssqlResult([r.recordset?.[0]?.id], undefined)
    return new MssqlResult(r.recordset ?? [], r.recordset?.columns)
  }
}

class MssqlResult implements SqlResult {
  private names?: string[]
  constructor(
    public rows: any[],
    private columns?: Record<string, { index: number }>,
  ) {}
  getColumnKeyInResultForIndexInSelect(index: number): string {
    if (this.columns) {
      this.names ??= Object.entries(this.columns)
        .sort((a, b) => a[1].index - b[1].index)
        .map(([name]) => name)
      return this.names[index]
    }
    if (this.rows.length == 0) throw Error('No rows')
    return Object.keys(this.rows[0])[index]
  }
}

export async function createMssqlDataProvider(
  config: string | Record<string, any>,
) {
  const mssql = await loadMssql()
  const pool = new mssql.ConnectionPool(config)
  await pool.connect()
  return new SqlDatabase(
    new MssqlDataProvider(
      pool,
      typeof config === 'string' ? undefined : config.options?.isolationLevel,
    ),
  )
}
