import { describe, expect, it } from 'vitest'
import {
  Entity,
  EntityBase,
  Field,
  Fields,
  InMemoryDataProvider,
  Relations,
  Remult,
  describeClass,
  getEntityRef,
  type DataProvider,
  type EntityDataProvider,
  type ValueConverter,
} from '../core'

// Returns the rows as they are, the way a database provider hands them over.
function rowsProvider(
  tables: Record<string, any[]>,
  honorSelect = true,
): DataProvider {
  const p: DataProvider = {
    getEntityDataProvider: (entity) =>
      ({
        find: async (options) =>
          tables[entity.key].map((row) => {
            if (!options?.select || !honorSelect) return row
            const r: any = {}
            for (const key of options.select) r[key] = row[key]
            return r
          }),
        count: async () => tables[entity.key].length,
      }) as Partial<EntityDataProvider> as EntityDataProvider,
    transaction: async (what) => what(p),
  }
  return p
}

class Status {
  static open = new Status('open')
  static closed = new Status('closed')
  constructor(public code: string) {}
}
const statusConverter: ValueConverter<Status> = {
  toJson: (x) => x?.code,
  fromJson: (x) => (Status as any)[x],
}

@Entity('items')
class Item extends EntityBase {
  @Fields.integer()
  id = 0
  @Fields.string()
  name = ''
  @Fields.number()
  amount = 0
  @Fields.boolean()
  active = false
  @Fields.date()
  createdAt?: Date
  @Fields.dateOnly()
  day?: Date
  @Fields.json()
  data?: { a: number; tags: string[] }
  @Fields.object({ valueConverter: statusConverter })
  status?: Status
  @Fields.string({ allowNull: true })
  note: string | null = null
}
const itemRow = () => ({
  id: 1,
  name: 'noam',
  amount: 1.5,
  active: true,
  createdAt: new Date('2024-03-01T10:20:30.123Z'),
  day: new Date(2024, 2, 1),
  data: { a: 1, tags: ['x', 'y'] },
  status: Status.open,
  note: null,
})

describe('loading rows: original values and change tracking', () => {
  async function load(row: any = itemRow()) {
    const remult = new Remult(rowsProvider({ items: [row] }))
    return (await remult.repo(Item).find())[0]
  }
  it('loads values and keeps originals equal to them', async () => {
    const raw = itemRow()
    const item = await load(raw)
    for (const f of item.$) {
      expect(f.valueChanged(), f.metadata.key).toBe(false)
      expect(f.originalValue, f.metadata.key).toEqual(f.value)
    }
    expect(item._.wasChanged()).toBe(false)
    expect(item.name).toBe('noam')
    expect(item.status).toBe(Status.open)
    expect(item.$.status.originalValue).toBe(Status.open)
    expect(item.$.note.originalValue).toBe(null)
    expect(item.$.note.originalValueIsNull()).toBe(true)
    expect(item.createdAt).toBe(raw.createdAt)
    expect(item.data).toBe(raw.data)
  })
  it('primitive fields', async () => {
    const item = await load()
    item.name = 'x'
    item.amount = 2
    item.active = false
    item.note = 'a'
    for (const key of ['name', 'amount', 'active', 'note'] as const)
      expect(item.$[key].valueChanged(), key).toBe(true)
    expect(item.$.id.valueChanged()).toBe(false)
    expect(item.$.name.originalValue).toBe('noam')
    expect(item.$.amount.originalValue).toBe(1.5)
    expect(item.$.active.originalValue).toBe(true)
    expect(item.$.note.originalValue).toBe(null)
    expect(item._.wasChanged()).toBe(true)
    item._.undoChanges()
    expect(item._.wasChanged()).toBe(false)
    expect(item.name).toBe('noam')
    expect(item.amount).toBe(1.5)
    expect(item.active).toBe(true)
    expect(item.note).toBe(null)
  })
  it('date field: original is a copy', async () => {
    const item = await load()
    const original = item.$.createdAt.originalValue as Date
    expect(original).toBeInstanceOf(Date)
    expect(original).not.toBe(item.createdAt)
    expect(original.getTime()).toBe(item.createdAt!.getTime())
    item.createdAt!.setFullYear(2030)
    expect(item.$.createdAt.valueChanged()).toBe(true)
    expect(item._.wasChanged()).toBe(true)
    expect((item.$.createdAt.originalValue as Date).toISOString()).toBe(
      '2024-03-01T10:20:30.123Z',
    )
    item._.undoChanges()
    expect(item.createdAt!.toISOString()).toBe('2024-03-01T10:20:30.123Z')
    expect(item._.wasChanged()).toBe(false)
  })
  it('date only field', async () => {
    const item = await load()
    expect(item.$.day.originalValue).not.toBe(item.day)
    expect(item.$.day.originalValue).toEqual(new Date(2024, 2, 1))
    item.day = new Date(2024, 2, 2)
    expect(item.$.day.valueChanged()).toBe(true)
    expect(item.$.day.originalValue).toEqual(new Date(2024, 2, 1))
  })
  it('json field: mutation is detected and original is a copy', async () => {
    const item = await load()
    expect(item.$.data.originalValue).not.toBe(item.data)
    expect(item.$.data.originalValue!.tags).not.toBe(item.data!.tags)
    item.data!.tags.push('z')
    item.data!.a = 2
    expect(item.$.data.valueChanged()).toBe(true)
    expect(item._.wasChanged()).toBe(true)
    expect(item.$.data.originalValue).toEqual({ a: 1, tags: ['x', 'y'] })
    item._.undoChanges()
    expect(item.data).toEqual({ a: 1, tags: ['x', 'y'] })
    expect(item._.wasChanged()).toBe(false)
  })
  it('custom converter field', async () => {
    const item = await load()
    item.status = Status.closed
    expect(item.$.status.valueChanged()).toBe(true)
    expect(item.$.status.originalValue).toBe(Status.open)
    item._.undoChanges()
    expect(item.status).toBe(Status.open)
    expect(item.$.status.valueChanged()).toBe(false)
  })
  it('original is what the converters give for the loaded value', async () => {
    const fields = new Remult().repo(Item).metadata.fields
    const values: Record<string, any[]> = {
      id: [0, -0, 7, 7.6, -3.2, '12', 1e21, NaN, null],
      name: ['', 'a', 5, true, null, '\ud800'],
      amount: [0, -0, 1.5, -1e300, NaN, Infinity, -Infinity, '3.5', null],
      active: [true, false, 1, 0, 'true', 'x', null],
      createdAt: [
        new Date(0),
        new Date(-62167219200000),
        new Date(-1e14),
        new Date(8.64e15),
        '2024-03-01T10:20:30.123Z',
        null,
      ],
      day: [
        new Date(2024, 0, 1),
        new Date(1999, 11, 31, 13),
        '2024-03-01',
        null,
      ],
      data: [{ a: 1 }, [1, { b: 2 }], 'text', 5, true, null],
      status: [Status.open, Status.closed, null],
      note: ['a', '', null],
    }
    for (const key in values) {
      const { valueConverter } = fields.find(key)
      for (const value of values[key]) {
        const item = await load({ ...itemRow(), [key]: value })
        const json = valueConverter.toJson(value)
        const expected =
          json === undefined || json === null
            ? json
            : valueConverter.fromJson(JSON.parse(JSON.stringify(json)))
        const actual = item.$.find(key).originalValue
        const what = `${key}: ${String(value)}`
        if (Number.isNaN(expected)) expect(actual, what).toBeNaN()
        else expect(actual, what).toStrictEqual(expected)
        expect(Object.is(actual, -0), what).toBe(Object.is(expected, -0))
        expect((item as any)[key], what).toBe(value)
      }
    }
  })
  it('a value the converter rejects fails the load with the field error', async () => {
    await expect(
      load({ ...itemRow(), createdAt: new Date('x') }),
    ).rejects.toMatchInlineSnapshot(
      `[Error: Created At: toJson failed for value Invalid Date. Error: Invalid time value]`,
    )
    await expect(
      load({ ...itemRow(), createdAt: 5 }),
    ).rejects.toMatchInlineSnapshot(
      `[Error: Created At: toJson failed for value 5. Error: Expected date but got 5]`,
    )
  })
  it('save updates the originals', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    const repo = remult.repo(Item)
    await repo.insert(itemRow())
    const item = (await repo.find())[0]
    expect(item._.wasChanged()).toBe(false)
    item.name = 'changed'
    item.data!.tags.push('z')
    item.createdAt = new Date('2025-01-01T00:00:00.000Z')
    item.status = Status.closed
    expect(
      [...item.$].filter((f) => f.valueChanged()).map((f) => f.metadata.key),
    ).toEqual(['name', 'createdAt', 'data', 'status'])
    await item.save()
    expect(item._.wasChanged()).toBe(false)
    expect(item.$.name.originalValue).toBe('changed')
    expect(item.$.data.originalValue).toEqual({ a: 1, tags: ['x', 'y', 'z'] })
    expect(item.$.status.originalValue).toBe(Status.closed)
    const again = (await repo.find())[0]
    expect(again._.toApiJson()).toEqual(item._.toApiJson())
    expect(again.name).toBe('changed')
    expect(again.createdAt!.toISOString()).toBe('2025-01-01T00:00:00.000Z')
    expect(again._.wasChanged()).toBe(false)
  })
  it('server expressions are calculated on load, sync and async', async () => {
    @Entity('items')
    class WithExpression {
      @Fields.integer()
      id = 0
      @Fields.string()
      name = ''
      @Fields.string({ serverExpression: (e: WithExpression) => e.name + '!' })
      shout = ''
      @Fields.string({
        serverExpression: async (e: WithExpression) => {
          await new Promise((r) => setTimeout(r, 1))
          return e.shout + '?'
        },
      })
      later = ''
    }
    const remult = new Remult(rowsProvider({ items: [{ id: 1, name: 'a' }] }))
    const [row] = await remult.repo(WithExpression).find()
    expect(row).toEqual({ id: 1, name: 'a', shout: 'a!', later: 'a!?' })
    const ref = getEntityRef(row)
    expect(ref.fields.later.originalValue).toBe('a!?')
    expect(ref.wasChanged()).toBe(false)
    const [partial] = await remult
      .repo(WithExpression)
      .find({ select: { id: true, name: true, shout: true } })
    expect(partial).toEqual({ id: 1, name: 'a', shout: 'a!' })
    expect('later' in partial).toBe(false)
  })
})

describe('loading rows: partial select', () => {
  // wide enough for the load to skip the fields that were not selected
  class Wide {
    id = 0
    name = ''
    f0 = 'default'
    f1 = 'default'
    when?: Date
  }
  const wideFields: Record<string, any> = {
    id: Fields.integer(),
    name: Fields.string(),
    when: Fields.date(),
  }
  const wideRow: any = { id: 1, name: 'noam', when: new Date(86400000) }
  for (let i = 0; i < 24; i++) {
    wideFields['f' + i] = Fields.string()
    wideRow['f' + i] = 'v' + i
  }
  describeClass(Wide, Entity('wide'), wideFields)

  @Entity('narrow')
  class Narrow {
    @Fields.integer()
    id = 0
    @Fields.string()
    name = ''
    @Fields.string()
    f0 = 'default'
    @Fields.date()
    when?: Date
  }
  const narrowRow = { id: 1, name: 'noam', f0: 'v0', when: new Date(86400000) }

  for (const [title, entity, honorSelect] of [
    ['wide', Wide, true],
    ['narrow', Narrow, true],
    ['wide, provider ignores select', Wide, false],
    ['narrow, provider ignores select', Narrow, false],
  ] as const) {
    const find = async () => {
      const remult = new Remult(
        rowsProvider({ wide: [wideRow], narrow: [narrowRow] }, honorSelect),
      )
      const repo = remult.repo<Wide | Narrow>(entity)
      const [row] = await repo.find({ select: { id: true, name: true } })
      return { row, ref: getEntityRef(row), repo }
    }
    describe(title, () => {
      it('selected fields are loaded and tracked', async () => {
        const { row, ref } = await find()
        expect(row.id).toBe(1)
        expect(row.name).toBe('noam')
        expect(ref.fields.name.originalValue).toBe('noam')
        expect(ref.wasChanged()).toBe(false)
        expect(ref.getId()).toBe(1)
        expect(ref.toApiJson()).toEqual({ id: 1, name: 'noam' })
        row.name = 'x'
        expect(ref.fields.name.valueChanged()).toBe(true)
        expect(ref.toApiJson()).toEqual({ id: 1, name: 'x' })
        ref.undoChanges()
        expect(row.name).toBe('noam')
      })
      if (honorSelect)
        it('unselected fields are absent', async () => {
          const { row, ref } = await find()
          expect(Object.keys(row)).toEqual(['id', 'name'])
          expect('f0' in row).toBe(false)
          expect('when' in row).toBe(false)
          expect(row.f0).toBe(undefined)
          for (const f of ref.fields) {
            if (f.metadata.key === 'id' || f.metadata.key === 'name') continue
            expect(f.value, f.metadata.key).toBe(undefined)
            expect(f.originalValue, f.metadata.key).toBe(undefined)
            expect(f.valueChanged(), f.metadata.key).toBe(false)
          }
          row.f0 = 'set'
          expect(ref.fields.f0.valueChanged()).toBe(true)
          expect(ref.fields.f0.originalValue).toBe(undefined)
          expect(ref.wasChanged()).toBe(true)
          ref.undoChanges()
          expect('f0' in row).toBe(false)
          expect(ref.wasChanged()).toBe(false)
        })
      else
        it('fields the provider returned anyway are loaded as before', async () => {
          const { row, ref } = await find()
          expect(row.f0).toBe('v0')
          expect(row.when).toEqual(new Date(86400000))
          expect(ref.fields.f0.originalValue).toBe('v0')
          expect(ref.fields.when.originalValue).toEqual(new Date(86400000))
          expect(ref.wasChanged()).toBe(false)
          expect(ref.toApiJson()).toEqual({ id: 1, name: 'noam' })
        })
      it('same as a full load for the selected fields', async () => {
        const { row, repo } = await find()
        const [full] = await repo.find()
        expect(full.f0).toBe('v0')
        expect(getEntityRef(full).fields.f0.originalValue).toBe('v0')
        expect(row.id).toBe(full.id)
        expect(row.name).toBe(full.name)
      })
    })
  }
  it('a value from the class is still seen for an unselected field', async () => {
    class WithAccessor {
      id = 0
      get f0() {
        return 'from getter'
      }
      set f0(_: string) {}
    }
    const fields: Record<string, any> = { id: Fields.integer() }
    for (let i = 0; i < 24; i++) fields['f' + i] = Fields.string()
    describeClass(WithAccessor, Entity('wide'), fields)
    const remult = new Remult(rowsProvider({ wide: [wideRow] }))
    const [row] = await remult.repo(WithAccessor).find({ select: { id: true } })
    expect(row.f0).toBe('from getter')
    expect(getEntityRef(row).fields.f0.originalValue).toBe('from getter')
    expect(getEntityRef(row).wasChanged()).toBe(false)
  })
  it('a setter of a selected field still sees the default of an unselected one', async () => {
    class WithSetter {
      id = 0
      seen: string[] = []
      private _f0 = ''
      get f0() {
        return this._f0
      }
      set f0(value: string) {
        this._f0 = value
        this.seen.push(this.f1)
      }
      f1 = 'default'
    }
    const fields: Record<string, any> = { id: Fields.integer() }
    for (let i = 0; i < 24; i++) fields['f' + i] = Fields.string()
    describeClass(WithSetter, Entity('wide'), fields)
    const remult = new Remult(rowsProvider({ wide: [wideRow] }))
    const [row] = await remult
      .repo(WithSetter)
      .find({ select: { id: true, f0: true } })
    expect(row.seen).toEqual(['default'])
    expect(row.f0).toBe(wideRow.f0)
    expect(row.f1).toBeUndefined()
  })
  it('a field the constructor locks stays, as undefined', async () => {
    class Locked {
      id = 0
      constructor() {
        Object.defineProperty(this, 'f0', {
          value: 'locked',
          writable: true,
          enumerable: true,
          configurable: false,
        })
      }
    }
    const fields: Record<string, any> = { id: Fields.integer() }
    for (let i = 0; i < 24; i++) fields['f' + i] = Fields.string()
    describeClass(Locked, Entity('wide'), fields)
    const remult = new Remult(rowsProvider({ wide: [wideRow] }))
    const [row] = await remult.repo(Locked).find({ select: { id: true } })
    expect(Object.keys(row)).toEqual(['id', 'f0'])
    expect((row as any).f0).toBe(undefined)
    expect(getEntityRef(row).wasChanged()).toBe(false)
  })
})

describe('loading rows: relations', () => {
  @Entity('categories')
  class Category {
    @Fields.integer()
    id = 0
    @Fields.string()
    name = ''
  }
  @Entity('tasks')
  class Task extends EntityBase {
    @Fields.integer()
    id = 0
    @Fields.string()
    title = ''
    @Fields.integer()
    categoryId = 0
    @Relations.toOne<Task, Category>(() => Category, 'categoryId')
    category?: Category
    @Field(() => Category)
    legacy?: Category
    @Relations.toOne(() => Category)
    reference?: Category
  }
  async function setup() {
    const remult = new Remult(new InMemoryDataProvider())
    const [c1, c2] = await remult.repo(Category).insert([
      { id: 1, name: 'one' },
      { id: 2, name: 'two' },
    ])
    const repo = remult.repo(Task)
    await repo.insert({
      id: 1,
      title: 'task',
      categoryId: 1,
      legacy: c1,
      reference: c2,
    })
    return { repo, c1, c2 }
  }
  it('not included', async () => {
    const { repo } = await setup()
    const [task] = await repo.find()
    expect(Object.keys(task)).toMatchInlineSnapshot(`
      [
        "id",
        "title",
        "categoryId",
        "legacy",
      ]
    `)
    expect(task.category).toBe(undefined)
    expect(task.reference).toBe(undefined)
    expect(task.legacy!.name).toBe('one')
    expect(task.$.categoryId.originalValue).toBe(1)
    expect(task.$.legacy.originalValue!.name).toBe('one')
    expect(task.$.reference.getId()).toBe(2)
    expect(task._.wasChanged()).toBe(false)
    expect(task._.toApiJson()).toMatchInlineSnapshot(`
      {
        "categoryId": 1,
        "id": 1,
        "legacy": 1,
        "reference": 2,
        "title": "task",
      }
    `)
  })
  it('included', async () => {
    const { repo } = await setup()
    const [task] = await repo.find({
      include: { category: true, reference: true },
    })
    expect(task.category!.name).toBe('one')
    expect(task.reference!.name).toBe('two')
    expect(task._.wasChanged()).toBe(false)
  })
  it('changes to relation fields are tracked and undone', async () => {
    const { repo, c2 } = await setup()
    const [task] = await repo.find({
      include: { category: true, reference: true },
    })
    task.categoryId = 2
    task.legacy = c2
    expect(task.$.categoryId.valueChanged()).toBe(true)
    expect(task.$.categoryId.originalValue).toBe(1)
    expect(task.$.legacy.valueChanged()).toBe(true)
    expect(task.$.legacy.originalValue!.name).toBe('one')
    expect(task._.wasChanged()).toBe(true)
    task._.undoChanges()
    expect(task.categoryId).toBe(1)
    expect(task.legacy!.name).toBe('one')
    expect(task._.wasChanged()).toBe(false)
  })
  it('a changed reference is saved', async () => {
    const { repo, c1 } = await setup()
    const [task] = await repo.find({ include: { reference: true } })
    task.reference = c1
    expect(task.$.reference.valueChanged()).toBe(true)
    await task.save()
    expect(task._.wasChanged()).toBe(false)
    const [again] = await repo.find({ include: { reference: true } })
    expect(again.reference!.name).toBe('one')
    expect(again._.wasChanged()).toBe(false)
  })
  it('select with a relation', async () => {
    const { repo } = await setup()
    const [task] = await repo.find({
      select: { id: true, categoryId: true },
      include: { category: true },
    })
    expect(task.category!.name).toBe('one')
    expect('title' in task).toBe(false)
    expect(task._.toApiJson()).toMatchInlineSnapshot(`
      {
        "categoryId": 1,
        "id": 1,
      }
    `)
    expect(task._.wasChanged()).toBe(false)
  })
})

describe('loading rows: originals read from the provider row', () => {
  @Entity('plain')
  class Plain {
    @Fields.integer()
    id = 0
    @Fields.string()
    name = ''
    @Fields.number()
    amount = 0
    @Fields.boolean()
    active = false
  }
  const find = async (row: any, entity: any = Plain) => {
    const remult = new Remult(rowsProvider({ plain: [row] }))
    const [item] = await remult.repo<Plain>(entity).find()
    return { item, ref: getEntityRef(item) }
  }
  it('changes made before the originals are first read', async () => {
    const { item, ref } = await find({
      id: 1,
      name: 'noam',
      amount: 1.5,
      active: true,
    })
    item.name = 'x'
    item.amount = 2
    item.active = false
    expect(ref.fields.name.originalValue).toBe('noam')
    expect(ref.fields.amount.originalValue).toBe(1.5)
    expect(ref.fields.active.originalValue).toBe(true)
    expect(
      [...ref.fields]
        .filter((f) => f.valueChanged())
        .map((f) => f.metadata.key),
    ).toEqual(['name', 'amount', 'active'])
    ref.undoChanges()
    expect(item).toEqual({ id: 1, name: 'noam', amount: 1.5, active: true })
    expect(ref.wasChanged()).toBe(false)
  })
  it('missing and null values', async () => {
    const { item, ref } = await find({ id: 1, name: null })
    expect('amount' in item).toBe(false)
    expect(ref.fields.name.originalValue).toBe(null)
    expect(ref.fields.amount.originalValue).toBe(undefined)
    expect(ref.wasChanged()).toBe(false)
    item.amount = 3
    expect(ref.fields.amount.valueChanged()).toBe(true)
    ref.undoChanges()
    expect('amount' in item).toBe(false)
  })
  it('values of another type are converted', async () => {
    const { item, ref } = await find({
      id: '7',
      name: 5,
      amount: '1.5',
      active: 'true',
    })
    expect(item).toEqual({ id: '7', name: 5, amount: '1.5', active: 'true' })
    expect(ref.fields.id.originalValue).toBe(7)
    expect(ref.fields.name.originalValue).toBe('5')
    expect(ref.fields.amount.originalValue).toBe(1.5)
    expect(ref.fields.active.originalValue).toBe(true)
  })
  it('an object in a primitive field is copied when loaded', async () => {
    const when = new Date(86400000)
    const { item, ref } = await find({ id: 1, name: when, amount: 1 })
    const text = when.toString()
    when.setFullYear(2030)
    expect(item.name).toBe(when)
    expect(ref.fields.name.originalValue).toBe(text)
    expect(ref.fields.name.valueChanged()).toBe(true)
    expect(ref.fields.amount.originalValue).toBe(1)
  })
  it('a value the load could not convert still fails the find', async () => {
    await expect(find({ id: 1, amount: BigInt(5) })).rejects.toThrow()
  })
  it('a server expression that writes another field', async () => {
    @Entity('plain')
    class WithExpression extends Plain {
      @Fields.string({
        serverExpression: (e: WithExpression) => {
          e.name = 'from expression'
          return 'x'
        },
      })
      calc = ''
    }
    const { item, ref } = await find({ id: 1, name: 'noam' }, WithExpression)
    expect(item.name).toBe('from expression')
    expect(ref.fields.name.originalValue).toBe('from expression')
    expect(ref.wasChanged()).toBe(false)
  })
  it('a field with its own setter', async () => {
    class WithSetter {
      id = 0
      declare name: string
      constructor() {
        let name = ''
        Object.defineProperty(this, 'name', {
          get: () => name,
          set: (value: string) => (name = value.toUpperCase()),
          enumerable: true,
          configurable: true,
        })
      }
    }
    describeClass(WithSetter, Entity('plain'), {
      id: Fields.integer(),
      name: Fields.string(),
    })
    const { item, ref } = await find({ id: 1, name: 'noam' }, WithSetter)
    expect(item.name).toBe('NOAM')
    expect(ref.fields.name.originalValue).toBe('NOAM')
    expect(ref.wasChanged()).toBe(false)
  })
  it('a setter that writes another field', async () => {
    class WithSetter {
      id = 0
      other = ''
      private _name = ''
      get name() {
        return this._name
      }
      set name(value: string) {
        this._name = value
        this.other = 'from ' + value
      }
    }
    describeClass(WithSetter, Entity('plain'), {
      id: Fields.integer(),
      other: Fields.string(),
      name: Fields.string(),
    })
    const remult = new Remult(
      rowsProvider({ plain: [{ id: 1, other: 'raw', name: 'noam' }] }),
    )
    const [item] = await remult.repo(WithSetter).find()
    const ref = getEntityRef(item)
    expect(item.other).toBe('from noam')
    expect(ref.fields.other.originalValue).toBe('from noam')
    expect(ref.wasChanged()).toBe(false)
  })
  it('save after a change', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    const repo = remult.repo(Plain)
    await repo.insert({ id: 1, name: 'noam', amount: 1.5, active: true })
    const [item] = await repo.find()
    item.name = 'changed'
    await repo.save(item)
    const ref = getEntityRef(item)
    expect(ref.wasChanged()).toBe(false)
    expect(ref.fields.name.originalValue).toBe('changed')
    expect(ref.fields.amount.originalValue).toBe(1.5)
    expect((await repo.find())[0]).toEqual({
      id: 1,
      name: 'changed',
      amount: 1.5,
      active: true,
    })
  })
})
