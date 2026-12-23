---
llm: 'Pattern - a custom filter with one implementation per database (SQL, Knex, in memory), so the same code runs on SQL in production and in memory in tests. Covers rawFilter and rawFilterPrepared.'
---

# One Filter, an Implementation per Database

A [raw filter](./custom-filter.md#leveraging-database-capabilities-with-raw-sql-in-custom-filters) lets a filter use the full power of the database. The price is that it only works on that database: a filter written with `SqlDatabase.rawFilter` does nothing useful on the in-memory data provider that you use in unit tests.

This article shows a pattern that solves that: **write a filter as a function that has an implementation for each database you use**. The code that uses the filter stays the same, and it runs on SQL in production and in memory in tests.

## The idea

Each data provider has its own raw filter, and **ignores the raw filters of the others**:

| Raw filter                                                                         | Used by                               |
| ---------------------------------------------------------------------------------- | ------------------------------------- |
| `SqlDatabase.rawFilter`                                                            | SQL databases (Postgres, SQLite, ...) |
| `KnexDataProvider.rawFilter`                                                       | Knex                                  |
| `ArrayEntityDataProvider.rawFilter`<br>`ArrayEntityDataProvider.rawFilterPrepared` | In memory, JSON files, IndexedDB      |

So a filter that puts several of them in one `$and` works on all of these databases. Each one runs its own implementation and skips the rest:

```ts
{
  $and: [
    SqlDatabase.rawFilter(/* the sql implementation */),
    ArrayEntityDataProvider.rawFilter(/* the in memory implementation */),
  ]
}
```

## A first filter

Order items whose total (`quantity * price`) is at least some amount. This compares two columns, so it can't be written as a regular `EntityFilter`.

```ts
import {
  ArrayEntityDataProvider,
  Entity,
  Fields,
  Filter,
  SqlDatabase,
  dbNamesOf,
} from 'remult'

@Entity('orderItems', { allowApiCrud: true })
export class OrderItem {
  @Fields.autoIncrement()
  id = 0
  @Fields.integer()
  orderId = 0
  @Fields.integer()
  productId = 0
  @Fields.number()
  quantity = 1
  @Fields.number()
  price = 0

  static totalAtLeast = Filter.createCustom<OrderItem, { amount: number }>(
    ({ amount }) => ({
      $and: [
        // SQL
        SqlDatabase.rawFilter(async ({ param }) => {
          const db = await dbNamesOf(OrderItem)
          return `${db.quantity} * ${db.price} >= ${param(amount)}`
        }),
        // In memory
        ArrayEntityDataProvider.rawFilter(
          (row) => row.quantity * row.price >= amount,
        ),
      ],
    }),
  )
}
```

The code that uses it does not know, or care, which database it runs on:

```ts
await repo(OrderItem).find({
  where: OrderItem.totalAtLeast({ amount: 100 }),
})
```

`Filter.createCustom` gives the filter a name, lets the frontend send it through the api, and evaluates it on the backend, where the database is. See [Custom Filters](./custom-filter.md).

### The row in the in-memory implementation

The function you give to `ArrayEntityDataProvider.rawFilter` gets the row **as it is stored**, not an entity instance:

- Its keys are db names. A field with `dbName: 'the_city'` is `row.the_city`.
- Its values are the stored json values. A `Date` field is an ISO string, a `Fields.dateOnly` is `'2024-01-31'`.

It runs for each row and must be sync.

## When the in-memory implementation needs data: the prepare stage

Many SQL filters use a sub query: _orders that have product X or Y_.

```sql
select * from orders
where id in (select orderId from orderItems where productId in (10, 20))
```

In memory there is no sub query. The filter has to first load the matching order items, and only then test each order. That first step is async, and the per row function is sync.

For that, use `ArrayEntityDataProvider.rawFilterPrepared`. It gets a **prepare** function with two stages:

```ts
ArrayEntityDataProvider.rawFilterPrepared(
  async ({ entityMetadata, dbNames }) => {
    // 1. prepare: runs once per query, can be async
    return (row) => true // 2. runs for each row, sync
  },
)
```

Here is the full filter, with both implementations:

```ts
import {
  ArrayEntityDataProvider,
  Entity,
  Fields,
  Filter,
  SqlDatabase,
  dbNamesOf,
  repo,
} from 'remult'

@Entity('orders', { allowApiCrud: true })
export class Order {
  @Fields.autoIncrement()
  id = 0
  @Fields.string()
  customer = ''

  static hasProducts = Filter.createCustom<Order, { productIds: number[] }>(
    ({ productIds }) => ({
      $and: [
        // SQL: a sub query
        SqlDatabase.rawFilter(async ({ filterToRaw }) => {
          const orders = await dbNamesOf(Order)
          const items = await dbNamesOf(OrderItem)
          return `${orders.id} in (
            select ${items.orderId} from ${items}
            where ${await filterToRaw(OrderItem, { productId: productIds })})`
        }),
        // In memory: load the order ids once, then test each row
        ArrayEntityDataProvider.rawFilterPrepared(async ({ dbNames }) => {
          const items = await repo(OrderItem).find({
            where: { productId: productIds },
          })
          const orderIds = new Set(items.map((item) => item.orderId))
          return (row) => orderIds.has(row[dbNames.$dbNameOf('id')])
        }),
      ],
    }),
  )
}
```

```ts
// orders that have product 10 or product 20
await repo(Order).find({
  where: Order.hasProducts({ productIds: [10, 20] }),
})
```

Things to know about prepare:

- It runs once for each query (`find`, `count`, `deleteMany`, `updateMany`...), so every query sees current data, and a filter object can be kept and reused.
- It is never called on an SQL database, so the in-memory implementation costs nothing in production.
- It works when the filter is nested in `$and`, `$or` and `$not`.

## Using it: SQL in production, memory in tests

In production the backend uses an SQL database:

```ts
// server
remultApi({
  entities: [Order, OrderItem],
  dataProvider: createPostgresDataProvider(),
})
```

In unit tests, use the in-memory data provider: no database to install, and every test starts empty.

```ts
import { beforeEach, expect, it } from 'vitest'
import { InMemoryDataProvider, remult, repo } from 'remult'

beforeEach(() => {
  remult.dataProvider = new InMemoryDataProvider()
})

it('finds orders by product', async () => {
  await repo(Order).insert([{ customer: 'Fay' }, { customer: 'Ann' }])
  await repo(OrderItem).insert([
    { orderId: 1, productId: 10 },
    { orderId: 2, productId: 30 },
  ])

  const orders = await repo(Order).find({
    where: Order.hasProducts({ productIds: [10, 20] }),
  })

  expect(orders.map((o) => o.customer)).toEqual(['Fay'])
})
```

The code under test, a `BackendMethod`, a controller or a service that calls `Order.hasProducts`, is the same code that runs in production.

### Make sure the implementations agree

Two implementations can drift apart. For the filters themselves, run the same tests on both: in memory, and an SQL database that needs no setup, such as an in-memory SQLite.

```ts
import Database from 'better-sqlite3'
import { beforeEach, describe } from 'vitest'
import { InMemoryDataProvider, SqlDatabase, remult, repo } from 'remult'
import { BetterSqlite3DataProvider } from 'remult/remult-better-sqlite3'

describe.each([
  { name: 'memory', create: () => new InMemoryDataProvider() },
  {
    name: 'sql',
    create: () =>
      new SqlDatabase(new BetterSqlite3DataProvider(new Database(':memory:'))),
  },
])('filters on $name', ({ create }) => {
  beforeEach(async () => {
    remult.dataProvider = create()
    await remult.dataProvider.ensureSchema?.([
      repo(Order).metadata,
      repo(OrderItem).metadata,
    ])
  })

  // the same tests as above
})
```

## Composing

A filter built this way is a regular filter. It works with other conditions and with other filters of the same kind:

```ts
await repo(Order).find({
  where: {
    customer: 'Fay',
    $and: [Order.hasProducts({ productIds: [10, 20] })],
  },
})

// orders that have none of these products
await repo(Order).count({
  $not: Order.hasProducts({ productIds: [10, 20] }),
})
```

## Making it reusable

When the same shape repeats, extract it to a function. This is a generic `field in (select ...)`, with both implementations:

```ts
import {
  ArrayEntityDataProvider,
  SqlDatabase,
  dbNamesOf,
  type EntityFilter,
  type Repository,
} from 'remult'

export function isInSelect<entityType, otherType>(
  repo: Repository<entityType>,
  field: keyof entityType & string,
  otherRepo: Repository<otherType>,
  otherField: keyof otherType & string,
  where: EntityFilter<otherType>,
): EntityFilter<entityType> {
  return {
    $and: [
      SqlDatabase.rawFilter(async ({ filterToRaw }) => {
        const db = await dbNamesOf(repo)
        const other = await dbNamesOf(otherRepo)
        return `${db.$dbNameOf(field)} in (
          select ${other.$dbNameOf(otherField)} from ${other}
          where ${await filterToRaw(otherRepo, where)})`
      }),
      ArrayEntityDataProvider.rawFilterPrepared(async ({ dbNames }) => {
        const { valueConverter } = otherRepo.fields.find(otherField)
        const values = new Set(
          (await otherRepo.find({ where })).map((row) =>
            valueConverter.toJson(row[otherField]),
          ),
        )
        const name = dbNames.$dbNameOf(field)
        return (row) => values.has(row[name])
      }),
    ],
  } as EntityFilter<entityType>
}
```

`hasProducts` then becomes:

```ts
static hasProducts = Filter.createCustom<Order, { productIds: number[] }>(
  ({ productIds }) =>
    isInSelect(repo(Order), 'id', repo(OrderItem), 'orderId', {
      productId: productIds,
    }),
)
```

## Good to know

- A database with no implementation in the filter ignores it, and returns rows as if the filter was not there. Add an implementation for every database you run on.
- Raw filters are evaluated by the data provider, on the backend. To use them from the frontend, wrap them with `Filter.createCustom`. Sending a raw filter directly through the api throws `database custom is not allowed with api calls.`
- Raw filters can't be used in the `where` of an `include`. Use `repo(Order).relations(order).items.find({ where })` instead.
- Passing an `async` function to `ArrayEntityDataProvider.rawFilter` throws an error. Use `rawFilterPrepared` for async work.
- MongoDB has no raw filter, a query with one fails there.
