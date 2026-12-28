---
tags:
  - Where
  - Filter
  - Entity Where
  - Entity Filter
llm: "EntityFilter operators - $in, $ne, $gt/$gte/$lt/$lte, contains, $and/$or, $not - for where clauses."
---

# EntityFilter

Used to filter the desired result set

### Basic example

```ts
where: {
  status: 1
}
```

( this will include only items where the status is equal to 1.

### In Statement

```ts
where:{ status:[1,3,5] }
//or
where:{ status:{ $in:[1,3,5]: } }
```

### Not Equal

```ts
where:{ status:{ "!=":1 }}
//or
where:{ status:{ $ne:1 }}
```

### Not in

```ts
where:{status:{ "!=":[1,2,3] }}
//or
where:{status:{ $ne:[1,2,3] }}
//or
where:{status:{ $nin:[1,2,3] }}
```

### Comparison operators

```ts
where:{ status:{ ">":1 }}
where:{ status:{ ">=":1 }}
where:{ status:{ "<":1 }}
where:{ status:{ "<=":1 }}
//or
where:{ status:{ $gt:1 }}
where:{ status:{ $gte:1 }}
where:{ status:{ $lt:1 }}
where:{ status:{ $lte:1 }}
```

### Contains

```ts
where: {
  name: {
    $contains: 'joe'
  }
}
```

### Not Contains

```ts
where: {
  name: {
    $notContains: 'joe'
  }
}
```

### Starts With

```ts
where: {
  name: {
    $startsWith: 'joe'
  }
}
```

### Ends With

```ts
where: {
  name: {
    $endsWith: 'joe'
  }
}
```

### Id Equal

```ts
where: {
  person: {
    $id: 123456
  }
}
```

### Multiple conditions has an `and` relationship

```ts
where: {
  status:1,
  archive:false
}
```

### $and

```ts
where: {
  $and: [{ status: 1 }, { archive: false }]
}
```

### $or

```ts
where: {
  $or: [{ status: 1 }, { archive: false }]
}
```

### $not

```ts
where: {
  $not: {
    status: 1
  }
}
```

## Undefined values

`undefined` in a filter throws an error, so a missing value never turns into "all rows":

```ts
await repo(Task).findFirst({ id: undefined })
// Error: "id" is undefined in a filter on "tasks"
```

Use `Filter.skip` when you do want to leave a condition out:

```ts
import { Filter } from 'remult'

await repo(Task).find({
  where: {
    status: status ? status : Filter.skip,
    createdAt: { $gte: from ?? Filter.skip },
  },
})
```

- `{}`, and `find()` with no `where`, still return all rows.
- `null` matches rows without a value.
- `undefined` in a list is dropped, since it equals nothing: `{ owner: [remult.user?.id] }` returns no rows when there is no user. It is an error where dropping it would match more rows, as in `$nin`.
- An `undefined` item in `$and` or `$or` is an error too. `Filter.skip` can be an item of `$and`, but not of `$or` or of a list.
- `deleteMany` and `updateMany` refuse a filter where every condition is skipped.

### Opting out

To ignore `undefined` as versions before 3.6 did, set this on both the frontend and the backend:

```ts
import { flags } from 'remult/internals'

// { id: undefined } does not filter by id
flags.ignoreUndefinedInFilter = true
// an undefined item in $and or $or is the same as {}
flags.ignoreUndefinedInAndOr = true
```

`deleteMany` and `updateMany` still refuse a filter with nothing but `undefined` in it.
