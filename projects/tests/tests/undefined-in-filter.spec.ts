import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type DataProvider,
  type EntityFilter,
  Entity,
  Field,
  Fields,
  Filter,
  InMemoryDataProvider,
  Relations,
  Remult,
  SqlDatabase,
  ValueListFieldType,
} from '../../core/index.js'
import { flags } from '../../core/internals.js'
import { BetterSqlite3DataProvider } from '../../core/remult-better-sqlite3.js'
import { TestApiDataProvider } from '../../core/server/index.js'
import { DataApi } from '../../core/src/data-api.js'
import { entity } from './dynamic-classes.js'

@ValueListFieldType()
class Status {
  static open = new Status('open')
  static closed = new Status('closed')
  constructor(public id: string) {}
}

@Entity('categories', { allowApiCrud: true })
class Category {
  @Fields.integer()
  id = 0
  @Fields.string()
  name = ''
}

@Entity('tasks', { allowApiCrud: true })
class Task {
  @Fields.integer()
  id = 0
  @Fields.string()
  title = ''
  @Fields.string({ allowNull: true })
  note: string | null = null
  @Field(() => Status)
  status = Status.open
  @Relations.toOne(() => Category)
  category?: Category
  @Fields.integer({ allowNull: true })
  otherId: number | null = null
  @Relations.toOne<Task, Category>(() => Category, {
    fields: { id: 'otherId' },
  })
  other?: Category

  static byTitle = Filter.createCustom<Task, { title?: string }>(
    ({ title }) => ({ title }),
    'byTitle',
  )
}

const u = undefined as any
const skip = Filter.skip

const providers: [string, () => Promise<DataProvider>][] = [
  ['memory', async () => new InMemoryDataProvider()],
  [
    'sqlite',
    async () =>
      new SqlDatabase(
        new BetterSqlite3DataProvider(
          new (await import('better-sqlite3')).default(':memory:'),
        ),
      ),
  ],
  [
    'api',
    async () =>
      TestApiDataProvider({ dataProvider: new InMemoryDataProvider() }),
  ],
]

async function seed(dataProvider: DataProvider) {
  const remult = new Remult(dataProvider)
  const categories = remult.repo(Category)
  const tasks = remult.repo(Task)
  await dataProvider.ensureSchema?.([categories.metadata, tasks.metadata])
  const category = await categories.insert({ id: 1, name: 'c' })
  await tasks.insert([
    { id: 1, title: 'a', note: 'n', category, otherId: 1 },
    { id: 2, title: 'b', status: Status.closed },
    { id: 3, title: 'c' },
  ])
  const ids = async (where: EntityFilter<Task>) =>
    (await tasks.find({ where, orderBy: { id: 'asc' } })).map((x) => x.id)
  return { remult, tasks, categories, ids }
}

afterEach(() => {
  flags.ignoreUndefinedInFilter = false
  flags.ignoreUndefinedInAndOr = false
})

describe.each(providers)('undefined in a filter - %s', (_, createProvider) => {
  let { tasks, categories, ids } = {} as Awaited<ReturnType<typeof seed>>
  beforeEach(async () => {
    ;({ tasks, categories, ids } = await seed(await createProvider()))
  })

  it.each<[string, EntityFilter<Task>]>([
    ['id', { id: u }],
    ['note', { title: 'a', note: u }],
    ['status', { status: u }],
    ['category', { category: u }],
    ['category.$id', { category: { $id: u } }],
    ['id.$in', { id: { $in: u } }],
    ['id.$ne', { id: { $ne: u } }],
    ['note.$ne', { note: { $ne: u } }],
    ['id.!=', { id: { '!=': u } }],
    ['id.$gt', { id: { $gt: u } }],
    ['id.$gte', { id: { $gte: u } }],
    ['id.$lt', { id: { $lt: u } }],
    ['id.$lte', { id: { $lte: u } }],
    ['title.$contains', { title: { $contains: u } }],
    ['title.$notContains', { title: { $notContains: u } }],
    ['title.$startsWith', { title: { $startsWith: u } }],
    ['title.$endsWith', { title: { $endsWith: u } }],
    ['id.$nin[]', { id: { $nin: [1, u] } }],
    ['id.$ne[]', { id: { $ne: [u] } }],
    ['id[]', { $not: { id: [1, u] } }],
    ['id', { $not: { id: u } }],
    ['id', { $or: [{ id: u }, { id: 1 }] }],
    ['id', { $and: [{ id: u }] }],
    ['$or[1]', { $or: [{ id: 1 }, u] }],
    ['$and[0]', { $and: [u] }],
    ['$and[1]', { $and: [{ id: 1 }, u] }],
    ['$or', { $or: u }],
    ['$and', { $and: u }],
    ['$not', { $not: u }],
  ])('throws on %s %j', async (path, where) => {
    const error = `"${path}" is undefined in a filter on "tasks"`
    await expect(tasks.find({ where })).rejects.toThrow(error)
    await expect(tasks.findFirst(where)).rejects.toThrow(error)
    await expect(tasks.count(where)).rejects.toThrow(error)
  })

  it('throws in every method that takes a filter', async () => {
    const where = { id: u }
    const error = /"id" is undefined in a filter on "tasks"/
    await expect(tasks.findOne({ where })).rejects.toThrow(error)
    await expect(
      tasks.findFirst(where, { createIfNotFound: true }),
    ).rejects.toThrow(error)
    await expect(tasks.findFirst(where, { useCache: true })).rejects.toThrow(
      error,
    )
    await expect(tasks.aggregate({ where, sum: ['id'] })).rejects.toThrow(error)
    await expect(tasks.groupBy({ where, group: ['title'] })).rejects.toThrow(
      error,
    )
    await expect(
      (async () => {
        for await (const _ of tasks.query({ where })) {
        }
      })(),
    ).rejects.toThrow(error)
    await expect(tasks.upsert({ where, set: { title: 'z' } })).rejects.toThrow(
      error,
    )
    await expect(
      tasks.upsert({ where: { title: 'a', id: u }, set: { note: 'z' } }),
    ).rejects.toThrow(error)
    expect(await tasks.count({ title: ['a', 'b', 'c'] })).toBe(3)
  })

  it.each<EntityFilter<Task>>([
    { id: u },
    { id: skip },
    { id: { $gt: u } },
    { id: { $gt: skip, $lt: skip } },
    { category: { $id: skip } },
    { title: 'a', id: u },
    { $and: [{ id: skip }, skip] },
    { $and: [u] },
    { $or: [{ id: skip }, { id: 1 }] },
    { $or: [u, { id: 1 }] },
  ])('deleteMany and updateMany refuse %o', async (where) => {
    await expect(tasks.deleteMany({ where })).rejects.toBeTruthy()
    await expect(
      tasks.updateMany({ where, set: { title: 'z' } }),
    ).rejects.toBeTruthy()
    expect(await ids({ title: ['a', 'b', 'c'] })).toEqual([1, 2, 3])
  })

  it('undefined in a list matches nothing', async () => {
    expect(await ids({ id: [u] })).toEqual([])
    expect(await ids({ note: [u] })).toEqual([])
    expect(await ids({ note: { $in: [u, 'n'] } })).toEqual([1])
    expect(await ids({ category: [u] })).toEqual([])
    expect(await ids({ category: { $id: [u] } })).toEqual([])
  })

  it('Filter.skip does not filter', async () => {
    expect(await ids({ id: skip })).toEqual([1, 2, 3])
    expect(await ids({ id: skip, title: 'a' })).toEqual([1])
    expect(await ids({ id: { $gt: 1, $lt: skip } })).toEqual([2, 3])
    expect(await ids({ id: { $gt: skip } })).toEqual([1, 2, 3])
    expect(await ids({ category: { $id: skip } })).toEqual([1, 2, 3])
    expect(await ids({ $and: [skip, { id: 1 }] })).toEqual([1])
    expect(await ids({ $and: skip, $or: skip, $not: skip })).toEqual([1, 2, 3])
    expect(await ids({ status: skip, category: skip, other: skip })).toEqual([
      1, 2, 3,
    ])
  })

  it('Filter.skip can not be an item of a list or of $or', async () => {
    await expect(ids({ id: [skip] })).rejects.toThrow(/Filter.skip can't be/)
    await expect(ids({ id: { $nin: [skip] } })).rejects.toThrow(
      /Filter.skip can't be/,
    )
    await expect(ids({ $or: [skip, { id: 1 }] })).rejects.toThrow(
      /Filter.skip can't be/,
    )
  })

  it('no filter and null keep working', async () => {
    expect(await ids({})).toEqual([1, 2, 3])
    expect(await ids(u)).toEqual([1, 2, 3])
    expect(await ids({ note: null })).toEqual([2, 3])
    expect(await ids({ note: { $ne: null } })).toEqual([1])
    expect(await ids({ status: null! })).toEqual([])
    expect(await ids({ status: Status.closed })).toEqual([2])
    expect(await tasks.findId(u)).toBeNull()
  })

  it('a row without an id is not a filter', async () => {
    await expect(
      ids({ category: categories.create({ id: u }) }),
    ).rejects.toThrow('"category" is filtered by a row that has no id')
    await expect(ids({ other: {} as Category })).rejects.toThrow(
      '"other" is filtered by a row where "id" is undefined',
    )
  })

  it('custom filter', async () => {
    expect(await ids(Task.byTitle({ title: 'a' }))).toEqual([1])
    await expect(ids(Task.byTitle({}))).rejects.toThrow(
      /"title" is undefined in a filter/,
    )
  })

  it('relations of rows without a value still load', async () => {
    const rows = await tasks.find({ include: { category: true, other: true } })
    expect(rows.map((x) => [x.category?.id, x.other?.id])).toEqual([
      [1, 1],
      [undefined, undefined],
      [undefined, undefined],
    ])
  })

  it('paging still works', async () => {
    const seen: number[] = []
    for await (const t of tasks.query({ pageSize: 2 })) seen.push(t.id)
    expect(seen).toEqual([1, 2, 3])
  })

  it('flags.ignoreUndefinedInAndOr', async () => {
    flags.ignoreUndefinedInAndOr = true
    expect(await ids({ $and: [u] })).toEqual([1, 2, 3])
    expect(await ids({ $and: [u, { id: 1 }] })).toEqual([1])
    expect(await ids({ $or: [u, { id: 1 }] })).toEqual([1, 2, 3])
    await expect(ids({ id: u })).rejects.toThrow('"id" is undefined')
    await expect(ids({ $or: [{ id: u }] })).rejects.toThrow('"id" is undefined')
    await expect(
      tasks.deleteMany({ where: { $and: [u] } }),
    ).rejects.toBeTruthy()
    await expect(
      tasks.deleteMany({ where: { $or: [u, { id: 1 }] } }),
    ).rejects.toBeTruthy()
    expect(await tasks.count()).toBe(3)
  })

  describe('flags.ignoreUndefinedInFilter', () => {
    beforeEach(() => {
      flags.ignoreUndefinedInFilter = true
    })
    it('ignores the condition', async () => {
      expect(await ids({ id: u })).toEqual([1, 2, 3])
      expect(await ids({ id: u, title: 'a' })).toEqual([1])
      expect(await ids({ id: skip })).toEqual([1, 2, 3])
    })
    it('does not cover $and and $or items', async () => {
      await expect(ids({ $and: [u] })).rejects.toThrow('"$and[0]" is undefined')
      await expect(ids({ $or: [u] })).rejects.toThrow('"$or[0]" is undefined')
    })
    it('deleteMany and updateMany still refuse it', async () => {
      const where = { id: u }
      await expect(tasks.deleteMany({ where })).rejects.toMatchObject({
        message: expect.stringContaining('requires a filter'),
      })
      await expect(
        tasks.updateMany({ where, set: { title: 'z' } }),
      ).rejects.toMatchObject({
        message: expect.stringContaining('requires a filter'),
      })
      expect(await ids({ title: ['a', 'b', 'c'] })).toEqual([1, 2, 3])
    })
  })
})

describe('undefined in a filter - backend rules', () => {
  const run = async (options: any, params: Record<string, any> = {}) => {
    const remult = new Remult(new InMemoryDataProvider())
    const Rows = entity(
      'rows',
      {
        id: Fields.integer(),
        owner: Fields.string(),
        status: Field(() => Status),
      },
      { allowApiCrud: true },
    )
    await remult.repo(Rows).insert([
      { id: 1, owner: 'x', status: Status.open },
      { id: 2, owner: 'y', status: Status.closed },
    ] as any)
    const repo = remult.repo(Rows)
    Object.assign(repo.metadata.options, options)
    let result: any
    const response = {
      success: (rows: any) =>
        (result = Array.isArray(rows) ? rows.map((x: any) => x.id) : rows),
      error: (e: any) => (result = e),
      notFound: () => (result = 'not found'),
      forbidden: () => (result = 'forbidden'),
    } as any
    const api = new DataApi(repo as any, remult)
    await api.getArray(
      response,
      { get: (k: string) => params[k] } as any,
      undefined,
    )
    const list = result
    await api.get(response, 1)
    return { list, one: result }
  }

  it.each(['apiPrefilter', 'backendPrefilter'])('%s', async (rule) => {
    const { list, one } = await run({ [rule]: () => ({ owner: undefined }) })
    expect(list.message).toMatch(/"owner" is undefined in a filter on "rows"/)
    expect(one.message).toMatch(/"owner" is undefined in a filter on "rows"/)
    expect((await run({ [rule]: () => ({ owner: skip }) })).list).toEqual([
      1, 2,
    ])
    expect((await run({ [rule]: () => ({ owner: 'y' }) })).list).toEqual([2])
    // no filter at all
    expect((await run({ [rule]: () => undefined })).list).toEqual([1, 2])
  })

  it.each(['apiPreprocessFilter', 'backendPreprocessFilter'])(
    '%s that returns nothing',
    async (rule) => {
      const { list, one } = await run({ [rule]: () => undefined })
      expect(list.message).toMatch(`"${rule}" is undefined`)
      expect(one.message).toMatch(`"${rule}" is undefined`)
      expect((await run({ [rule]: (f: any) => f })).list).toEqual([1, 2])
    },
  )

  it('value list in a request', async () => {
    const list = async (params: any) => (await run({}, params)).list
    expect(await list({ status: 'open' })).toEqual([1])
    expect(await list({ 'status.ne': 'open' })).toEqual([2])
    expect(await list({ 'status.in': '["open","closed"]' })).toEqual([1, 2])
    for (const [key, value, shown] of [
      ['status', 'bogus', 'bogus'],
      ['status', '', ''],
      ['status.ne', 'bogus', 'bogus'],
      ['status.in', '["open","bogus"]', 'bogus'],
    ])
      expect(await list({ [key]: value })).toEqual({
        message: `Invalid value "${shown}" for filter "${key}"`,
        httpStatusCode: 400,
      })
  })
})

it('insert with preventDefault and no id does not load another row', async () => {
  const Rows = entity(
    'prevented',
    { id: Fields.integer(), name: Fields.string() },
    {
      saving: (row, e) => {
        if (row.id === undefined) e.preventDefault()
      },
    },
  )
  const repo = new Remult(new InMemoryDataProvider()).repo(Rows)
  await repo.insert({ id: 1, name: 'other' } as any)
  const row: any = await repo.insert({ name: 'mine' } as any)
  expect(row.name).toBe('mine')
  expect(row.id).toBeUndefined()
})

it('a partial compound id matches nothing', async () => {
  const remult = new Remult(new InMemoryDataProvider())
  const Rows = entity(
    'compound',
    { a: Fields.string(), b: Fields.string() },
    { id: { a: true, b: true } as any },
  )
  const repo = remult.repo(Rows)
  await repo.insert({ a: '1', b: '1' } as any)
  expect(await repo.findId('1,1' as any)).toBeTruthy()
  expect(await repo.findId('1' as any)).toBeFalsy()
})

it('Filter.skip fits any field type and survives JSON as no filter', () => {
  const skipIf = (x?: string): EntityFilter<Task> => ({
    title: x ? x : Filter.skip,
    status: x ? Status.open : Filter.skip,
    category: x ? { $id: 1 } : Filter.skip,
    $or: x ? [{ id: 1 }] : Filter.skip,
  })
  expect(JSON.parse(JSON.stringify(skipIf()))).toEqual({})
})
