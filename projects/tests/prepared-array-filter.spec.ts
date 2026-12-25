import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import {
  ArrayEntityDataProvider,
  Entity,
  Fields,
  Filter,
  InMemoryDataProvider,
  JsonDataProvider,
  Relations,
  Remult,
  SqlDatabase,
  type ClassType,
  type EntityFilter,
} from '../core/index.js'
import { BetterSqlite3DataProvider } from '../core/remult-better-sqlite3.js'
import { TestApiDataProvider } from '../core/server/index.js'
import {
  PafCustomer,
  pafEntities,
  preparedArrayFilterTests,
} from './dbs/shared-tests/prepared-array-filter.js'

describe('prepared array filter, in memory', () => {
  preparedArrayFilterTests(async () => new Remult(new InMemoryDataProvider()))
})
describe('prepared array filter, json', () => {
  preparedArrayFilterTests(async () => {
    const storage: Record<string, string> = {}
    return new Remult(
      new JsonDataProvider({
        getItem: (key) => storage[key],
        setItem: (key, value) => {
          storage[key] = value
        },
      }),
    )
  })
})
describe('prepared array filter, json with raw json', () => {
  preparedArrayFilterTests(async () => {
    const storage: Record<string, any> = {}
    return new Remult(
      new JsonDataProvider({
        supportsRawJson: true,
        getItem: async (key) => storage[key],
        setItem: async (key, value) => {
          storage[key] = value
        },
      }),
    )
  })
})
describe('prepared array filter, sql', () => {
  preparedArrayFilterTests(
    async () => {
      const db = new SqlDatabase(
        new BetterSqlite3DataProvider(new Database(':memory:')),
      )
      const remult = new Remult(db)
      await db.ensureSchema(
        pafEntities.map((x: ClassType<any>) => remult.repo(x).metadata),
      )
      return remult
    },
    { sql: true },
  )
})

@Entity('pafItems')
class Item {
  @Fields.integer()
  id = 0
  @Fields.string()
  name = ''
}
async function items(count = 5) {
  const repo = new Remult(new InMemoryDataProvider()).repo(Item)
  await repo.insert(
    Array.from({ length: count }, (_, i) => ({ id: i + 1, name: 'n' + i })),
  )
  return repo
}
const idsOf = (rows: { id: number }[]) => rows.map((x) => x.id)

describe('array raw filter', () => {
  it('sync form', async () => {
    const repo = await items()
    let calls = 0
    const f = ArrayEntityDataProvider.rawFilter((x) => {
      calls++
      return x.id == 1 || x.id == 3
    })
    expect(idsOf(await repo.find({ where: f }))).toEqual([1, 3])
    expect(calls).toBe(5)
    expect(await repo.count(f)).toBe(2)
    expect(await repo.count({ $or: [f, { id: 4 }] })).toBe(3)
    expect(await repo.count({ $not: f })).toBe(3)
    expect(await repo.count({ $and: [f], id: { $gt: 1 } })).toBe(1)
    expect(await repo.deleteMany({ where: f })).toBe(2)
    expect(await repo.count()).toBe(3)
  })
  it('sync form with a truthy result', async () => {
    const repo = await items()
    expect(
      await repo.count(ArrayEntityDataProvider.rawFilter((x) => x.name)),
    ).toBe(5)
  })
  it('sync form that returns a promise fails', async () => {
    const repo = await items()
    await expect(
      repo.find({
        where: ArrayEntityDataProvider.rawFilter((async () => true) as any),
      }),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: ArrayEntityDataProvider.rawFilter: the filter returned a promise, for async work use ArrayEntityDataProvider.rawFilterPrepared]`,
    )
  })
  it('prepare runs once per query and the predicate once per row', async () => {
    const repo = await items(200)
    let prepare = 0
    let rows = 0
    const f = ArrayEntityDataProvider.rawFilterPrepared(async () => {
      prepare++
      const even = new Set(Array.from({ length: 100 }, (_, i) => (i + 1) * 2))
      return (row) => {
        rows++
        return even.has(row.id)
      }
    })
    expect((await repo.find({ where: f })).length).toBe(100)
    expect([prepare, rows]).toEqual([1, 200])
    expect(await repo.count(f)).toBe(100)
    expect([prepare, rows]).toEqual([2, 400])
  })
  it('prepare can be sync and gets the entity and db names', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    const repo = remult.repo(PafCustomer)
    await repo.insert([
      { id: 1, city: 'london' },
      { id: 2, city: 'paris' },
    ])
    let args: any
    const f = ArrayEntityDataProvider.rawFilterPrepared((x) => {
      args = x
      return (row) => row[x.dbNames.$dbNameOf('city')] == 'paris'
    })
    expect(idsOf(await repo.find({ where: f }))).toEqual([2])
    expect(args.entityMetadata).toBe(repo.metadata)
    expect(args.dbNames.$dbNameOf(repo.fields.city)).toBe('the_city')
  })
  it('each query keeps its own prepared state', async () => {
    const repo = await items()
    let call = 0
    const waiting: (() => void)[] = []
    const f = ArrayEntityDataProvider.rawFilterPrepared(async () => {
      const mine = ++call
      await new Promise<void>((res) => waiting.push(res))
      return (row) => row.id == mine
    })
    const first = repo.find({ where: f })
    const second = repo.find({ where: { $not: f } })
    const third = repo.count({ $or: [f, { id: 5 }] })
    await new Promise((res) => setTimeout(res, 10))
    expect(call).toBe(3)
    waiting.reverse().forEach((x) => x())
    expect(idsOf(await first)).toEqual([1])
    expect(idsOf(await second)).toEqual([1, 3, 4, 5])
    expect(await third).toBe(2)
  })
  it('prepare is not called when the filter is not used in a query', async () => {
    const repo = await items()
    let prepare = 0
    const f: EntityFilter<Item> = ArrayEntityDataProvider.rawFilterPrepared(
      () => {
        prepare++
        return () => true
      },
    )
    await repo.findId(1)
    await repo.find()
    await Filter.getPreciseValues(repo.metadata, f)
    expect(() =>
      Filter.entityFilterToJson(repo.metadata, f),
    ).toThrowErrorMatchingInlineSnapshot(
      `[Error: database custom is not allowed with api calls.]`,
    )
    repo.create(f as any)
    expect(prepare).toBe(0)
  })
  it('a failing prepare fails the query and the next query works', async () => {
    for (const repo of [
      await items(),
      await (async () => {
        let storage = ''
        const repo = new Remult(
          new JsonDataProvider({
            getItem: () => storage,
            setItem: (_, value) => {
              storage = value
            },
          }),
        ).repo(Item)
        await repo.insert([{ id: 1 }, { id: 2 }])
        return repo
      })(),
    ]) {
      let fail = true
      const f = ArrayEntityDataProvider.rawFilterPrepared(async () => {
        if (fail) throw new Error('prepare failed')
        return (row) => row.id == 2
      })
      await expect(repo.find({ where: f })).rejects.toThrow('prepare failed')
      await expect(repo.count(f)).rejects.toThrow('prepare failed')
      fail = false
      expect(idsOf(await repo.find({ where: f }))).toEqual([2])
    }
  })
  it('prepare that does not return a function fails', async () => {
    const repo = await items()
    await expect(
      repo.find({
        where: ArrayEntityDataProvider.rawFilterPrepared(
          (async () => true) as any,
        ),
      }),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: ArrayEntityDataProvider.rawFilterPrepared: prepare should return a function that gets a row and returns a boolean]`,
    )
  })
  it('relations', async () => {
    @Entity('pafParents')
    class Parent {
      @Fields.integer()
      id = 0
      @Relations.toMany(() => Child, 'parent')
      children?: Child[]
    }
    @Entity('pafChildren')
    class Child {
      @Fields.integer()
      id = 0
      @Fields.integer()
      parent = 0
    }
    const remult = new Remult(new InMemoryDataProvider())
    const parent = await remult.repo(Parent).insert({ id: 1 })
    await remult.repo(Child).insert([
      { id: 1, parent: 1 },
      { id: 2, parent: 1 },
      { id: 3, parent: 2 },
    ])
    let prepare = 0
    const f = ArrayEntityDataProvider.rawFilterPrepared(async () => {
      prepare++
      return (row) => row.id > 1
    })
    expect(
      idsOf(
        await remult.repo(Parent).relations(parent).children.find({ where: f }),
      ),
    ).toEqual([2])
    expect(prepare).toBe(1)
    // include with a where serializes the filter, as with any raw filter
    for (const where of [
      f,
      ArrayEntityDataProvider.rawFilter((row) => row.id > 1),
    ])
      await expect(
        remult.repo(Parent).findFirst({}, { include: { children: { where } } }),
      ).rejects.toThrow('database custom is not allowed with api calls.')
    expect(prepare).toBe(1)
  })
  it('on the server through the api, and not allowed from the client', async () => {
    let prepare = 0
    const f = ArrayEntityDataProvider.rawFilterPrepared(async () => {
      prepare++
      return (row) => row.id != 2
    })
    @Entity('pafApiItems', {
      allowApiCrud: true,
      apiPrefilter: () => f,
    })
    class ApiItem {
      @Fields.integer()
      id = 0
    }
    const repo = new Remult(TestApiDataProvider()).repo(ApiItem)
    await repo.insert([{ id: 1 }, { id: 2 }, { id: 3 }])
    prepare = 0
    expect(idsOf(await repo.find())).toEqual([1, 3])
    expect(prepare).toBe(1)
    expect(await repo.count()).toBe(2)
    expect(prepare).toBe(2)
    await expect(repo.find({ where: f })).rejects.toThrow(
      'database custom is not allowed with api calls.',
    )
    expect(prepare).toBe(2)
  })
})
