---
llm: "isInSelect - a reusable `field in (select ...)` filter that runs as a sub query on SQL and as a prepared raw filter in memory."
---

# Filtering by a Sub Query: `isInSelect`

Some filters depend on rows of another entity: _orders that have product X or Y_, _customers with an open order_, _tasks of active projects_.

In SQL this is a sub query:

```sql
select * from orders
where id in (select orderId from orderItems where productId in (10, 20))
```

This article builds a reusable `isInSelect` filter that does that, and also works on the in-memory, JSON and IndexedDB data providers, so the same code runs in tests and in the browser.

## The entities

```ts
import { Entity, Fields } from 'remult'

@Entity('orders', { allowApiCrud: true })
export class Order {
  @Fields.autoIncrement()
  id = 0
  @Fields.string()
  customer = ''
}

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
}
```

## The `isInSelect` filter

A raw filter is ignored by data providers that do not understand it. So we return two raw filters in one `$and`: SQL databases use the first, in-memory data providers use the second.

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
      // SQL: field in (select otherField from other where ...)
      SqlDatabase.rawFilter(async ({ filterToRaw }) => {
        const db = await dbNamesOf(repo)
        const other = await dbNamesOf(otherRepo)
        return `${db.$dbNameOf(field)} in (
          select ${other.$dbNameOf(otherField)} from ${other}
          where ${await filterToRaw(otherRepo, where)})`
      }),
      // In memory: run the inner query once, then test each row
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

### How the in-memory part works

`ArrayEntityDataProvider.rawFilterPrepared` gets a **prepare** function. It has two stages:

1. **Prepare** runs once per query (`find`, `count`, `deleteMany`...). It can be `async`, so this is where the inner query runs.
2. The function it returns runs for **each row**, and must be sync.

```ts
ArrayEntityDataProvider.rawFilterPrepared(async ({ entityMetadata, dbNames }) => {
  // once per query
  return (row) => true // once per row
})
```

- `row` is the stored row: its keys are db names and its values are the stored (json) values. That is why the example uses `dbNames.$dbNameOf(field)` and `valueConverter.toJson`.
- Prepare runs again for every query, so a filter object can be kept and reused, and each query sees current data.
- Prepare is never called on an SQL database.

::: tip
For a filter that needs no async work, use the simpler `ArrayEntityDataProvider.rawFilter((row) => ...)`.
:::

## Orders that have product X or Y

Wrap it in a [custom filter](./custom-filter.md), so it has a name, can be sent from the frontend, and is evaluated on the backend:

```ts
import { Entity, Fields, Filter, repo } from 'remult'

@Entity('orders', { allowApiCrud: true })
export class Order {
  @Fields.autoIncrement()
  id = 0
  @Fields.string()
  customer = ''

  static hasProducts = Filter.createCustom<Order, { productIds: number[] }>(
    ({ productIds }) =>
      isInSelect(repo(Order), 'id', repo(OrderItem), 'orderId', {
        productId: productIds,
      }),
  )
}
```

Orders that have product 10 **or** product 20:

```ts
await repo(Order).find({
  where: Order.hasProducts({ productIds: [10, 20] }),
})
```

On an SQL database this runs:

```sql
select id, customer from orders
where id in (
  select orderId from orderItems
  where productId in (10, 20))
```

In memory, the order items are queried once, and each order is tested against the set of `orderId` values that were found.

## Composing it

It is a regular filter, so it works with other conditions, `$and`, `$or` and `$not`.

Orders of a customer that have product 10 or 20:

```ts
await repo(Order).find({
  where: {
    customer: 'Fay',
    $and: [Order.hasProducts({ productIds: [10, 20] })],
  },
})
```

Orders that have product 10 **and** product 20:

```ts
await repo(Order).find({
  where: {
    $and: [
      Order.hasProducts({ productIds: [10] }),
      Order.hasProducts({ productIds: [20] }),
    ],
  },
})
```

Orders that have none of them:

```ts
await repo(Order).count({
  $not: Order.hasProducts({ productIds: [10, 20] }),
})
```

The inner `where` is a regular `EntityFilter` too, for example products 10 or 20 with a quantity of at least 5:

```ts
isInSelect(repo(Order), 'id', repo(OrderItem), 'orderId', {
  productId: [10, 20],
  quantity: { $gte: 5 },
})
```

## Good to know

- Raw filters are evaluated by the data provider, so they run on the backend. To use `isInSelect` from the frontend, wrap it with `Filter.createCustom` as shown above. Sending a raw filter directly through the api throws `database custom is not allowed with api calls.`
- Raw filters can't be used in the `where` of an `include`. Use `repo(Order).relations(order).items.find({ where })` instead.
- Passing an `async` function to `ArrayEntityDataProvider.rawFilter` throws an error, use `rawFilterPrepared` for async work.
- On a large in-memory table the inner query loads all its matching rows. Narrow it with the inner `where`.
- For other ways of filtering by related rows, see [Filtering and Relations](./filtering-and-relations.md).
