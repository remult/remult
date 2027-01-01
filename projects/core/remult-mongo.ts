import {
  ObjectId,
  type ClientSession,
  type Db,
  type FindOptions,
  type MongoClient,
} from 'mongodb'
import type {
  DataProvider,
  EntityDataProvider,
  EntityDataProviderFindOptions,
  EntityFilter,
  EntityMetadata,
  FieldMetadata,
  Remult,
} from './index.js'
import { Filter } from './index.js'
import type { EntityDbNamesBase } from './src/filter/filter-consumer-bridge-to-sql-request.js'
import {
  dbNamesOf,
  dbNamesOfWithForceSqlExpression,
} from './src/filter/filter-consumer-bridge-to-sql-request.js'
import type { FilterConsumer } from './src/filter/filter-interfaces.js'
import { remult as remultContext } from './src/remult-proxy.js'
import type { RepositoryOverloads } from './src/remult3/RepositoryImplementation.js'
import { getRepository } from './src/remult3/RepositoryImplementation.js'
import { getRepositoryInternals } from './src/remult3/repository-internals.js'
import { getRowAfterUpdate } from './src/data-providers/sql-database.js'
import type { EntityDataProviderGroupByOptions } from './src/data-interfaces.js'
import {
  GroupByCountMember,
  GroupByOperators,
  type GroupByOperator,
  type InsertOrUpdateOptions,
} from './src/remult3/remult3.js'
import { NullSort } from './src/sort.js'

let nullSortWarned = false
// `$sort` has no NULL option, so Mongo sorts NULL lowest whatever NullSort says.
function warnIfNullSortIgnored() {
  const order = NullSort.order
  if (nullSortWarned || order === 'native') return
  if (order.asc === 'NULLS FIRST' && order.desc === 'NULLS LAST') return
  nullSortWarned = true
  console.warn(
    '[remult] NullSort is ignored on Mongo, which sorts NULL lowest: paginator() can skip or repeat rows',
  )
}

export class MongoDataProvider implements DataProvider {
  constructor(
    private db: Db,
    private client: MongoClient | undefined,
    options?: { session?: ClientSession; disableTransactions?: boolean },
  ) {
    this.session = options?.session
    this.disableTransactions = Boolean(options?.disableTransactions)
  }
  session?: ClientSession
  disableTransactions = false
  static getDb(dataProvider?: DataProvider) {
    const r = (dataProvider || remultContext.dataProvider) as MongoDataProvider
    if (!r.db) throw 'the data provider is not a MongoDataProvider'
    return { db: r.db, session: r.session }
  }
  async ensureSchema(entities: EntityMetadata[]): Promise<void> {
    for (const entity of entities) {
      const m = new MongoEntityDataProvider(this.db, entity, this.session)
      await m.ensureSchema()
    }
  }
  getEntityDataProvider(entity: EntityMetadata): EntityDataProvider {
    return new MongoEntityDataProvider(this.db, entity, this.session)
  }
  async transaction(
    action: (dataProvider: DataProvider) => Promise<void>,
  ): Promise<void> {
    if (this.disableTransactions) {
      await action(this)
    } else {
      if (!this.client)
        throw new Error("Can't use transactions within transactions")
      let session = await this.client.startSession()

      session.startTransaction()

      const db = this.client.db(this.db.databaseName)
      try {
        await action(new MongoDataProvider(db, undefined, { session }))
        await session.commitTransaction()
      } catch (err) {
        await session.abortTransaction()
        throw err
      } finally {
        await session.endSession()
      }
    }
  }
  static async filterToRaw<entityType>(
    entity: RepositoryOverloads<entityType>,
    condition: EntityFilter<entityType>,
  ) {
    const repo = getRepository(entity)
    var b = new FilterConsumerBridgeToMongo(
      await dbNamesOfWithForceSqlExpression(repo.metadata),
    )
    b._addWhere = false
    await (
      await getRepositoryInternals(repo)._translateWhereToFilter(condition)
    ).__applyToConsumer(b)
    let r = await b.resolveWhere()
    return r
  }
}
// Older versions wrote NULL as this marker, which sorts above numbers and strings.
const NULL = { $null: '$null' }
// `$in: [null, NULL]` fails: Mongo cannot nest `$` under `$in`.
function nullFilter(name: string) {
  return { $or: [{ [name]: null }, { [name]: { $eq: NULL } }] }
}
function isNull(x: any) {
  return x?.$null === NULL.$null
}
class MongoEntityDataProvider implements EntityDataProvider {
  async ensureSchema() {
    const { collection, e } = await this.collection()
    if (
      !(await this.db.collections()).find(
        (x) => x.collectionName == e.$entityName,
      )
    ) {
      await this.db.createCollection(e.$entityName)
      if (
        this.entity.idMetadata.field &&
        e.$dbNameOf(this.entity.idMetadata.field) != '_id'
      ) {
        const index: any = {}
        for (const f of this.entity.idMetadata.fields) {
          index[e.$dbNameOf(f)] = 1
        }
        try {
          await collection.createIndex(index, { unique: true })
        } catch (err) {
          throw err
        }
      }
    }
  }
  constructor(
    private db: Db,
    private entity: EntityMetadata,
    private session?: ClientSession,
  ) {}

  translateFromDb(
    row: any,
    nameProvider: EntityDbNamesBase,
    select?: string[],
  ) {
    let result: any = {}
    for (const col of this.entity.fields) {
      if (select && !select.includes(col.key)) continue
      let val = row[nameProvider.$dbNameOf(col)]
      if (val === undefined) {
        if (!col.allowNull) {
          if (col.valueType === String) val = ''
        } else val = null
      }
      if (isNull(val)) val = null
      result[col.key] = fromDb(col, val)
    }
    return result
  }
  translateToDb(row: any, nameProvider: EntityDbNamesBase) {
    let result: any = {}
    for (const col of this.entity.fields) {
      if (col.dbReadOnly || col.isServerExpression) continue
      result[nameProvider.$dbNameOf(col)] = toDb(col, row[col.key])
    }
    return result
  }
  async count(where: Filter): Promise<number> {
    const { collection, e } = await this.collection()
    let x = new FilterConsumerBridgeToMongo(e)
    where.__applyToConsumer(x)
    let w = await x.resolveWhere()

    return await collection.countDocuments(w, { session: this.session })
  }
  async groupBy(options?: EntityDataProviderGroupByOptions): Promise<any[]> {
    let { collection, e } = await this.collection()
    let x = new FilterConsumerBridgeToMongo(e)
    const pipeLine: any[] = []
    if (options?.where) {
      options.where.__applyToConsumer(x)
      let where = await x.resolveWhere()
      pipeLine.push({ $match: where })
    }
    const processResultRow: ((mongoRow: any, resultRow: any) => void)[] = []
    const $group: any = {
      __count: { $sum: 1 },
    }
    processResultRow.push((mongoRow, resultRow) => {
      resultRow[GroupByCountMember] = mongoRow.__count
    })
    pipeLine.push({ $group })
    const $addFields: any = {}
    pipeLine.push({ $addFields })
    const mongoAggregate: Record<
      GroupByOperator,
      (column: string, name: string) => void
    > = {
      sum: (column, name) => ($group[name] = { $sum: column }),
      avg: (column, name) => ($group[name] = { $avg: column }),
      min: (column, name) => ($group[name] = { $min: column }),
      max: (column, name) => ($group[name] = { $max: column }),
      distinctCount: (column, name) => {
        $group[name + '_temp'] = { $addToSet: column }
        $addFields[name] = { $size: `$${name + '_temp'}` }
      },
    }

    if (options?.group) {
      $group._id = {}
      for (const element of options.group) {
        const name = e.$dbNameOf(element)
        $group._id[name] = `$${name}`

        processResultRow.push((mongoRow, resultRow) => {
          resultRow[element.key] = element.valueConverter.fromDb(
            mongoRow._id[name],
          )
        })
      }
    } else {
      $group._id = null
    }
    // `$group` returns no row when nothing matches, SQL returns one without a `group by`.
    const noRows: any = { __count: 0 }
    for (const operator of GroupByOperators) {
      if (options?.[operator]) {
        for (const element of options[operator]) {
          const name = e.$dbNameOf(element) + '_' + operator
          mongoAggregate[operator](`$${e.$dbNameOf(element)}`, name)
          noRows[name] =
            operator === 'sum' || operator === 'distinctCount' ? 0 : null
          processResultRow.push((mongoRow, resultRow) => {
            let val = mongoRow[name]
            if (operator === 'min' || operator === 'max')
              val = fromDb(element, val)
            resultRow[element.key] = {
              ...resultRow[element.key],
              [operator]: val,
            }
          })
        }
      }
    }

    if (options?.orderBy?.length) {
      warnIfNullSortIgnored()
      let sort: any = {}
      for (const x of options.orderBy) {
        const direction = x.isDescending ? -1 : 1
        switch (x.operation) {
          case 'count':
            sort['__count'] = direction
            break
          case undefined:
            sort['_id.' + e.$dbNameOf(x.field!)] = direction
            break
          default:
            sort[e.$dbNameOf(x.field!) + '_' + x.operation] = direction
            break
        }
      }
      pipeLine.push({ $sort: sort })
    }

    const grouped = Boolean(options?.group?.length)
    // As in SQL, a pure aggregate is a single row and is not paged.
    if (options?.limit && grouped) {
      // `$group` has no order of its own, so pages could overlap without a sort.
      if (!options.orderBy?.length) pipeLine.push({ $sort: { _id: 1 } })
      const page = Math.max(options.page || 1, 1)
      if (page > 1) pipeLine.push({ $skip: (page - 1) * options.limit })
      pipeLine.push({ $limit: options.limit })
    }

    const r = await collection
      .aggregate(pipeLine, { session: this.session })
      .toArray()
    if (!r.length && !grouped) r.push(noRows)
    const r2 = r.map((x) => {
      let resultRow: any = {}
      for (const f of processResultRow) {
        f(x, resultRow)
      }
      return resultRow
    })
    return r2
  }
  async find(options: EntityDataProviderFindOptions): Promise<any[]> {
    let { collection, e } = await this.collection()
    let x = new FilterConsumerBridgeToMongo(e)
    if (options?.where) options.where.__applyToConsumer(x)
    let where = await x.resolveWhere()
    let op: FindOptions<any> = {
      session: this.session,
    }
    if (options.limit) {
      op.limit = options.limit
      if (options.page) {
        op.skip = (options.page - 1) * options.limit
      }
    }
    if (options.orderBy) {
      if (options.orderBy.Segments.some((s) => s.path || s.count || s.nulls))
        throw new Error(
          "This data provider can't order by a related field or place nulls",
        )
      warnIfNullSortIgnored()
      op.sort = {}
      for (const s of options.orderBy.Segments) {
        op.sort[e.$dbNameOf(s.field)] = s.isDescending ? -1 : 1
      }
    }
    return await Promise.all(
      await collection
        .find(where, op)
        .map((x) => this.translateFromDb(x, e, options.select))
        .toArray(),
    )
  }
  async update(
    id: any,
    data: any,
    options?: InsertOrUpdateOptions,
  ): Promise<any> {
    let { collection, e } = await this.collection()
    let f = new FilterConsumerBridgeToMongo(e)
    Filter.fromEntityFilter(
      this.entity,
      this.entity.idMetadata.getIdFilter(id),
    ).__applyToConsumer(f)

    let newR: any = {}
    let keys = Object.keys(data)
    for (const f of this.entity.fields) {
      if (!f.dbReadOnly && !f.isServerExpression) {
        if (keys.includes(f.key)) {
          newR[e.$dbNameOf(f)] = toDb(f, data[f.key])
        }
      }
    }
    let r = await collection.updateOne(
      await f.resolveWhere(),
      {
        $set: newR,
      },
      { session: this.session },
    )
    if (options?.select === 'none') return undefined!
    return getRowAfterUpdate(this.entity, this, data, id, 'update')
  }
  async delete(ids: any[]): Promise<void> {
    if (ids.length === 0) return
    const { e, collection } = await this.collection()
    let f = new FilterConsumerBridgeToMongo(e)
    Filter.fromEntityFilter(
      this.entity,
      this.entity.idMetadata.getIdFilter(...ids),
    ).__applyToConsumer(f)
    await collection.deleteMany(await f.resolveWhere(), {
      session: this.session,
    })
  }
  async insert(data: any[], options?: InsertOrUpdateOptions): Promise<any[]> {
    if (data.length === 0) return []
    let { collection, e } = await this.collection()
    const docs = []
    for (const row of data) docs.push(await this.translateToDb(row, e))
    const r = await collection.insertMany(docs, { session: this.session })
    if (options?.select === 'none') return data.map(() => undefined!)
    const result: any[] = []
    for (let i = 0; i < data.length; i++) {
      result.push(
        await this.translateFromDb(
          await collection.findOne(
            { _id: r.insertedIds[i] },
            { session: this.session },
          ),
          e,
        ),
      )
    }
    return result
  }

  private async collection() {
    const e = await dbNamesOfWithForceSqlExpression(
      this.entity,
      undefined,
      true,
    )
    const collection = this.db.collection(e.$entityName)
    return { e, collection }
  }
}

class FilterConsumerBridgeToMongo implements FilterConsumer {
  _addWhere = true
  promises: Promise<void>[] = []
  result = [] as (() => any)[]
  async resolveWhere() {
    while (this.promises.length > 0) {
      let p = this.promises
      this.promises = []
      for (const pr of p) {
        await pr
      }
    }
    if (this.result.length > 0) return { $and: this.result.map((x) => x()) }
    else return {}
  }

  constructor(private nameProvider: EntityDbNamesBase) {}

  custom(key: string, customItem: any): void {
    throw new Error('Custom filter should be translated before it gets here')
  }

  or(orElements: Filter[]) {
    this.promises.push(
      (async () => {
        let result: any[] = []
        for (const element of orElements) {
          let f = new FilterConsumerBridgeToMongo(this.nameProvider)
          f._addWhere = false
          element.__applyToConsumer(f)
          let where = await f.resolveWhere()
          if (where?.$and?.length) {
            result.push(where)
          } else return //since empty or is all rows;
        }
        this.result.push(() => ({
          $or: result,
        }))
      })(),
    )
  }
  not(element: Filter) {
    this.promises.push(
      (async () => {
        let f = new FilterConsumerBridgeToMongo(this.nameProvider)
        f._addWhere = false
        element.__applyToConsumer(f)
        let where = await f.resolveWhere()
        if (where) {
          this.result.push(() => ({
            $nor: [where],
          }))
        }
      })(),
    )
  }
  isNull(col: FieldMetadata): void {
    this.result.push(() => nullFilter(this.nameProvider.$dbNameOf(col)))
  }
  isNotNull(col: FieldMetadata): void {
    this.result.push(() => ({
      $nor: [nullFilter(this.nameProvider.$dbNameOf(col))],
    }))
  }
  isIn(col: FieldMetadata, val: any[]): void {
    this.result.push(() => ({
      [this.nameProvider.$dbNameOf(col)]: {
        $in: val.map((x) => toDb(col, x)),
      },
    }))
  }
  isEqualTo(col: FieldMetadata, val: any): void {
    this.add(col, val, '$eq')
  }
  isDifferentFrom(col: FieldMetadata, val: any): void {
    this.add(col, val, '$ne')
  }
  isGreaterOrEqualTo(col: FieldMetadata, val: any): void {
    this.add(col, val, '$gte')
  }
  isGreaterThan(col: FieldMetadata, val: any): void {
    this.add(col, val, '$gt')
  }
  isLessOrEqualTo(col: FieldMetadata, val: any): void {
    this.add(col, val, '$lte')
  }
  isLessThan(col: FieldMetadata, val: any): void {
    this.add(col, val, '$lt')
  }
  public containsCaseInsensitive(col: FieldMetadata, val: any): void {
    this.addRegex(col, val)
  }
  public notContainsCaseInsensitive(col: FieldMetadata, val: any): void {
    this.addRegex(col, val, '', '', true)
  }
  public startsWithCaseInsensitive(col: FieldMetadata, val: any): void {
    this.addRegex(col, val, '^')
  }
  public endsWithCaseInsensitive(col: FieldMetadata, val: any): void {
    this.addRegex(col, val, '', '$')
  }

  private addRegex(
    col: FieldMetadata,
    val: string,
    start = '',
    end = '',
    negate = false,
  ) {
    this.result.push(() => {
      const regex = {
        $regex:
          start + toDb(col, val).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + end,
        $options: 'i',
      }
      return {
        [this.nameProvider.$dbNameOf(col)]: negate ? { $not: regex } : regex,
      }
    })
  }

  private add(
    col: FieldMetadata,
    val: any,
    operator: string,
    moreOptions?: any,
  ) {
    this.result.push(() => ({
      [this.nameProvider.$dbNameOf(col)]: {
        [operator]: toDb(col, val),
        ...moreOptions,
      },
    }))
  }

  databaseCustom(databaseCustom: any): void {
    throw 'error'
    //   this.promises.push((async () => {
    //     if (databaseCustom?.buildSql) {
    //       let item = new CustomSqlFilterBuilder(this.knex);
    //       await databaseCustom.buildSql(item);
    //       if (item.sql) {
    //         this.addToWhere("(" + item.sql + ")");
    //       }
    //     }
    //   })());
  }
}
function toDb(col: FieldMetadata, val: any) {
  if (col.valueConverter.fieldTypeInDb == 'dbid')
    return val ? new ObjectId(val) : val === null ? null : undefined
  return col.valueConverter.toDb(val)
}
function fromDb(col: FieldMetadata, val: any) {
  if (col.valueConverter.fieldTypeInDb == 'dbid')
    return val ? val.toHexString() : val === null ? null : undefined
  return col.valueConverter.fromDb(val)
}
