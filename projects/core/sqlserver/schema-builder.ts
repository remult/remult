import type { FieldMetadata } from '../src/column-interfaces.js'
import type { SqlDatabase } from '../src/data-providers/sql-database.js'
import type { EntityDbNamesBase } from '../src/filter/filter-consumer-bridge-to-sql-request.js'
import {
  dbNamesOf,
  shouldCreateEntity,
  shouldNotCreateField,
} from '../src/filter/filter-consumer-bridge-to-sql-request.js'
import type { EntityMetadata } from '../src/remult3/remult3.js'
import { isAutoIncrement } from '../src/remult3/RepositoryImplementation.js'
import { ValueConverters } from '../src/valueConverters.js'

function unwrap(name: string) {
  const last = name.split('.').pop()!
  return last.startsWith('[') && last.endsWith(']')
    ? last.slice(1, -1).replace(/]]/g, ']')
    : last
}

export function mssqlColumnSyntax(
  x: FieldMetadata,
  dbName: string,
  tableName: string,
) {
  const notNull = (defaultValue: string) =>
    x.allowNull
      ? ''
      : ` not null CONSTRAINT [${tableName}_${unwrap(dbName)}_default] DEFAULT '${defaultValue}'`
  const inDb = x.valueConverter.fieldTypeInDb
  let result = dbName
  if (isAutoIncrement(x)) return result + ' int identity(1,1) not null'
  if (x.valueType == Number) {
    result += ' ' + (inDb == 'integer' ? 'int' : inDb || 'decimal(18, 2)')
    result += notNull('0')
  } else if (x.valueType == Date) {
    if (inDb) result += ' ' + inDb
    else if (x.valueConverter == ValueConverters.DateOnly) result += ' date'
    else result += ' datetime2'
  } else if (x.valueType == Boolean) {
    result += ' bit' + notNull('0')
  } else if (inDb == 'integer') {
    result += ' int' + notNull('0')
  } else if (inDb) {
    result += ' ' + (inDb == 'json' ? 'nvarchar(max)' : inDb) + notNull('')
  } else if (x.valueType === String) {
    result += ` nvarchar(${(x.options as any).maxLength || 255})` + notNull('')
  } else result += ' nvarchar(max)' + notNull('')
  return result
}

export class MssqlSchemaBuilder {
  //@internal
  static logToConsole = true

  constructor(private pool: SqlDatabase) {}

  async ensureSchema(entities: EntityMetadata[]) {
    for (const entity of entities) {
      const e = await dbNamesOf(entity, this.pool.wrapIdentifier)
      try {
        if (shouldCreateEntity(entity, e)) {
          await this.createIfNotExist(entity)
          await this.verifyAllColumns(entity)
        }
      } catch (err) {
        console.error('failed verify structure of ' + e.$entityName + ' ', err)
        throw err
      }
    }
  }

  async createIfNotExist(entity: EntityMetadata): Promise<void> {
    const c = this.pool.createCommand()
    const e = await dbNamesOf(entity, this.pool.wrapIdentifier)
    const r = await c.execute(
      `select 1 as x where object_id(${c.param(e.$entityName)}, 'U') is not null`,
    )
    if (r.rows.length == 0) {
      const sql = await this.createTableScript(entity)
      if (MssqlSchemaBuilder.logToConsole) console.info(sql)
      await this.pool.execute(sql)
    }
  }

  /* @internal*/
  async getAddColumnScript(entity: EntityMetadata, field: FieldMetadata) {
    const e = await dbNamesOf(entity, this.pool.wrapIdentifier)
    return `ALTER TABLE ${e.$entityName} ADD ${mssqlColumnSyntax(
      field,
      e.$dbNameOf(field),
      unwrap(e.$entityName),
    )}`
  }

  /* @internal*/
  async createTableScript(entity: EntityMetadata) {
    const e: EntityDbNamesBase = await dbNamesOf(
      entity,
      this.pool.wrapIdentifier,
    )
    const table = unwrap(e.$entityName)
    const cols: string[] = []
    for (const x of entity.fields) {
      if (!shouldNotCreateField(x, e) || isAutoIncrement(x))
        cols.push(mssqlColumnSyntax(x, e.$dbNameOf(x), table))
    }
    cols.push(
      `CONSTRAINT ${this.pool.wrapIdentifier(table + '_pkey')} PRIMARY KEY (${entity.idMetadata.fields
        .map((f) => e.$dbNameOf(f))
        .join(', ')})`,
    )
    return `CREATE TABLE ${e.$entityName} (${cols.join(', ')})`
  }

  async verifyAllColumns<T extends EntityMetadata>(entity: T) {
    try {
      const cmd = this.pool.createCommand()
      const e = await dbNamesOf(entity, this.pool.wrapIdentifier)
      const cols = (
        await cmd.execute(
          `select name from sys.columns where object_id = object_id(${cmd.param(e.$entityName)})`,
        )
      ).rows.map((x) => String(x.name).toLowerCase())
      for (const col of entity.fields) {
        if (!shouldNotCreateField(col, e)) {
          if (!cols.includes(unwrap(e.$dbNameOf(col)).toLowerCase())) {
            const sql = await this.getAddColumnScript(entity, col)
            if (MssqlSchemaBuilder.logToConsole) console.info(sql)
            await this.pool.execute(sql)
          }
        }
      }
    } catch (err) {
      console.error(err)
    }
  }
}
