import { beforeEach, expect, it } from 'vitest'
import {
  ArrayEntityDataProvider,
  Entity,
  Fields,
  Filter,
  SqlDatabase,
  dbNamesOf,
  type EntityFilter,
  type Remult,
  type Repository,
} from '../../../core/index.js'

@Entity('pafCustomers')
export class PafCustomer {
  @Fields.integer()
  id = 0
  @Fields.string()
  name = ''
  @Fields.string({ dbName: 'the_city' })
  city = ''
  @Fields.integer({ allowNull: true })
  referredBy: number | null = null
}
@Entity('pafOrders')
export class PafOrder {
  @Fields.integer()
  id = 0
  @Fields.integer({ dbName: 'customer' })
  customerId = 0
  @Fields.string()
  status = ''
}

export const pafEntities = [PafCustomer, PafOrder]

export function isInSelect<entityType, otherType>(
  repo: Repository<entityType>,
  field: keyof entityType & string,
  otherRepo: Repository<otherType>,
  otherField: keyof otherType & string,
  where: EntityFilter<otherType>,
  stats?: { prepare: number; rows: number; sql: number },
): EntityFilter<entityType> {
  return {
    $and: [
      SqlDatabase.rawFilter(async ({ filterToRaw }) => {
        if (stats) stats.sql++
        const db = await dbNamesOf(repo)
        const other = await dbNamesOf(otherRepo)
        return `${db.$dbNameOf(field)} in (select ${other.$dbNameOf(
          otherField,
        )} from ${other} where ${await filterToRaw(otherRepo, where)})`
      }),
      ArrayEntityDataProvider.rawFilterPrepared(async ({ dbNames }) => {
        if (stats) stats.prepare++
        const meta = otherRepo.fields.find(otherField)
        const values = new Set(
          (await otherRepo.find({ where })).map((x) =>
            meta.valueConverter.toJson(x[otherField]),
          ),
        )
        const name = dbNames.$dbNameOf(field)
        return (row) => {
          if (stats) stats.rows++
          return values.has(row[name])
        }
      }),
    ],
  } as EntityFilter<entityType>
}

export function preparedArrayFilterTests(
  getRemult: () => Promise<Remult>,
  options: { sql?: boolean } = {},
) {
  let remult: Remult
  let customers: Repository<PafCustomer>
  let orders: Repository<PafOrder>
  let stats: { prepare: number; rows: number; sql: number }
  const ids = (rows: { id: number }[]) => rows.map((x) => x.id).sort()
  const withOpenOrders = () =>
    isInSelect(customers, 'id', orders, 'customerId', { status: 'open' }, stats)

  beforeEach(async () => {
    remult = await getRemult()
    customers = remult.repo(PafCustomer)
    orders = remult.repo(PafOrder)
    stats = { prepare: 0, rows: 0, sql: 0 }
    await customers.insert([
      { id: 1, name: 'a', city: 'london', referredBy: null },
      { id: 2, name: 'b', city: 'paris', referredBy: 1 },
      { id: 3, name: 'c', city: 'london', referredBy: 1 },
      { id: 4, name: 'd', city: 'rome', referredBy: 3 },
    ])
    await orders.insert([
      { id: 1, customerId: 1, status: 'open' },
      { id: 2, customerId: 1, status: 'open' },
      { id: 3, customerId: 2, status: 'closed' },
      { id: 4, customerId: 3, status: 'open' },
    ])
  })
  function expectOnePreparePerQuery(queries = 1) {
    if (options.sql) {
      expect(stats.prepare).toBe(0)
      expect(stats.rows).toBe(0)
      expect(stats.sql).toBeGreaterThan(0)
    } else {
      expect(stats.prepare).toBe(queries)
      expect(stats.sql).toBe(0)
    }
  }

  it('find', async () => {
    expect(ids(await customers.find({ where: withOpenOrders() }))).toEqual([
      1, 3,
    ])
    expectOnePreparePerQuery()
    if (!options.sql) expect(stats.rows).toBe(4)
  })
  it('find with order, limit and select', async () => {
    expect(
      await customers.find({
        where: withOpenOrders(),
        orderBy: { id: 'desc' },
        limit: 1,
        select: { id: true, name: true },
      }),
    ).toMatchObject([{ id: 3, name: 'c' }])
    expectOnePreparePerQuery()
  })
  it('count', async () => {
    expect(await customers.count(withOpenOrders())).toBe(2)
    expectOnePreparePerQuery()
  })
  it('findFirst and combined with a regular filter', async () => {
    expect(
      (await customers.findFirst({
        $and: [withOpenOrders()],
        city: 'london',
        id: { $gt: 1 },
      }))!.id,
    ).toBe(3)
    expectOnePreparePerQuery()
  })
  it('$or', async () => {
    expect(
      ids(
        await customers.find({
          where: { $or: [withOpenOrders(), { city: 'rome' }] },
        }),
      ),
    ).toEqual([1, 3, 4])
    expectOnePreparePerQuery()
  })
  it('$not', async () => {
    expect(
      ids(await customers.find({ where: { $not: withOpenOrders() } })),
    ).toEqual([2, 4])
    expectOnePreparePerQuery()
  })
  it('nested $and, $or and $not', async () => {
    expect(
      ids(
        await customers.find({
          where: {
            $and: [
              {
                $or: [
                  { $not: { $or: [withOpenOrders(), { id: 4 }] } },
                  { $and: [withOpenOrders(), { city: 'london', id: 3 }] },
                ],
              },
            ],
          },
        }),
      ),
    ).toEqual([2, 3])
    if (options.sql) expect(stats.prepare).toBe(0)
    else expect(stats.prepare).toBe(2)
  })
  it('one filter object used twice in a query is prepared once', async () => {
    const f = withOpenOrders()
    expect(
      ids(await customers.find({ where: { $and: [f, { $or: [f, f] }] } })),
    ).toEqual([1, 3])
    expectOnePreparePerQuery()
  })
  it('one filter object in consecutive queries sees fresh data', async () => {
    const f = withOpenOrders()
    expect(await customers.count(f)).toBe(2)
    await orders.insert({ id: 5, customerId: 4, status: 'open' })
    expect(await customers.count(f)).toBe(3)
    expectOnePreparePerQuery(2)
  })
  it('concurrent queries with one filter object', async () => {
    const f = withOpenOrders()
    const [a, b, c] = await Promise.all([
      customers.find({ where: f }),
      customers.count(f),
      customers.find({ where: { $not: f } }),
    ])
    expect(ids(a)).toEqual([1, 3])
    expect(b).toBe(2)
    expect(ids(c)).toEqual([2, 4])
    expectOnePreparePerQuery(3)
  })
  it('inner query on the same entity', async () => {
    expect(
      ids(
        await customers.find({
          where: isInSelect(
            customers,
            'id',
            customers,
            'referredBy',
            { city: { $ne: 'rome' } },
            stats,
          ),
        }),
      ),
    ).toEqual([1])
    expectOnePreparePerQuery()
  })
  it('filter on a field with a different db name', async () => {
    expect(
      ids(
        await orders.find({
          where: isInSelect(orders, 'customerId', customers, 'id', {
            city: 'london',
          }),
        }),
      ),
    ).toEqual([1, 2, 4])
  })
  it('deleteMany', async () => {
    expect(await customers.deleteMany({ where: withOpenOrders() })).toBe(2)
    expect(ids(await customers.find())).toEqual([2, 4])
    expectOnePreparePerQuery()
  })
  it('updateMany', async () => {
    expect(
      await customers.updateMany({
        where: withOpenOrders(),
        set: { city: 'x' },
      }),
    ).toBe(2)
    expect(ids(await customers.find({ where: { city: 'x' } }))).toEqual([1, 3])
    expectOnePreparePerQuery()
  })
  it('groupBy and aggregate', async () => {
    expect(
      (
        await customers.groupBy({
          group: ['city'],
          where: withOpenOrders(),
        })
      ).map((x) => [x.city, x.$count]),
    ).toEqual([['london', 2]])
    expectOnePreparePerQuery()
    expect(
      (await customers.aggregate({ where: withOpenOrders() })).$count,
    ).toBe(2)
  })
  it('query', async () => {
    const result: number[] = []
    for await (const c of customers.query({
      where: withOpenOrders(),
      pageSize: 1,
    }))
      result.push(c.id)
    expect(result.sort()).toEqual([1, 3])
    if (options.sql) expect(stats.prepare).toBe(0)
  })
  it('no rows', async () => {
    await customers.deleteMany({ where: { id: { $gt: 0 } } })
    expect(await customers.find({ where: withOpenOrders() })).toEqual([])
    expect(await customers.count(withOpenOrders())).toBe(0)
  })
  it('through a custom filter', async () => {
    const custom = Filter.createCustom<PafCustomer, { status: string }>(
      async ({ status }) =>
        isInSelect(customers, 'id', orders, 'customerId', { status }, stats),
      'withOrders',
    )
    ;(PafCustomer as any).withOrders = custom
    try {
      expect(
        ids(
          await customers.find({
            where: { $or: [custom({ status: 'closed' }), { id: 4 }] },
          }),
        ),
      ).toEqual([2, 4])
      expectOnePreparePerQuery()
    } finally {
      delete (PafCustomer as any).withOrders
    }
  })
}
