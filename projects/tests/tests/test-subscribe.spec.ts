import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFailed,
  vi,
} from 'vitest'
import { InMemoryDataProvider } from '../../core/'
import { Entity, EntityBase, Field, Fields, Relations } from '../../core'
import { Remult } from '../../core/src/context'
import { Validators } from '../../core/src/validators'

describe('test subscribe', () => {
  it('basics', async () => {
    let repo = new Remult(new InMemoryDataProvider()).repo(myEntity)
    for (const del of await repo.find()) {
      await del.delete()
    }
    let state = {
      title: '',
      wasChanged: false,
      isNew: false,
      error: '',
      titleError: '',
    }
    let i = repo.create()
    let r = i._.subscribe(() => {
      state.title = i.title
      state.wasChanged = i._.wasChanged()
      state.isNew = i._.isNew()
      state.error = i._.error!
      state.titleError = i.$.title.error!
    })
    i.title = 'a'
    expect(state.title).toBe('a')
    i.title = 'ab'
    expect(state.title).toBe('ab')
    expect(state.wasChanged).toBe(true)
    expect(state.isNew).toBe(true)
    let x = i.save()
    expect(i._.isLoading).toBe(true)
    await x
    expect(i._.isLoading).toBe(false)
    expect(state.title).toBe('ab')
    expect(state.wasChanged).toBe(false)
    expect(state.isNew).toBe(false)
    i.$.title.error = 'error'
    expect(state.titleError).toBe('error')
    i._.error = 'error'
    expect(state.error).toBe('error')
  })
  it('observed', async () => {
    let repo = new Remult(new InMemoryDataProvider()).repo(myEntity)
    for (const del of await repo.find()) {
      await del.delete()
    }
    let i = repo.create()
    let observed = false
    i._.subscribe({
      reportChanged: () => {},
      reportObserved: () => (observed = true),
    })

    function testObserved(what: () => void) {
      observed = false
      what()
      expect(observed).toBe(true)
    }
    testObserved(() => {
      i.title.toString()
    })
    testObserved(() => {
      i.$.title.valueChanged()
    })
    testObserved(() => {
      i.isNew()
    })
    testObserved(() => {
      i._.wasChanged()
    })
  })
  it('refInitWorks', async () => {
    let repo = new Remult(new InMemoryDataProvider()).repo(myEntity)
    for (const del of await repo.find()) {
      await del.delete()
    }
    entityRefInitCount = 0
    let remultInitCount = 0
    Remult.entityRefInit = () => remultInitCount++

    let i = repo.create({ title: 'a' })
    expect(entityRefInitCount).toBe(1)
    expect(remultInitCount).toBe(1)
    await i.save()
    expect(entityRefInitCount).toBe(1)
    expect(remultInitCount).toBe(1)
    Remult.entityRefInit = undefined
  })
  it('test subscribe with many to one', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    const repo = remult.repo(entityWithManyToOne)
    for (const del of await repo.find()) {
      await del.delete()
    }
    let refRowA = await remult.repo(myEntity).create({ title: 'a' }).save()
    let refRowB = await remult.repo(myEntity).create({ title: 'b' }).save()
    let reflect = { title: '' }
    let r = repo.create()
    let sub = r._.subscribe(() => (reflect.title = r.entity?.title!))
    r.entity = refRowA
    expect(reflect.title).toBe('a')
    sub()
    r.entity = refRowB
    expect(reflect.title).toBe('a')
  })
  it('test subscribe to field with many to one', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    const repo = remult.repo(entityWithManyToOne)
    for (const del of await repo.find()) {
      await del.delete()
    }
    let refRowA = await remult.repo(myEntity).create({ title: 'a' }).save()
    let refRowB = await remult.repo(myEntity).create({ title: 'b' }).save()
    let reflect = { title: '' }
    let r = repo.create()

    let sub = r.$.entity!.subscribe(() => (reflect.title = r.entity?.title!))
    r.entity = refRowA
    expect(reflect.title).toBe('a')
    sub()
    r.entity = refRowB
    expect(reflect.title).toBe('a')
  })
})
describe('field subscribers', () => {
  const changesOf = (subscribe: (listener: () => void) => void) => {
    const changes = { count: 0 }
    subscribe(() => changes.count++)
    return changes
  }

  it('notifies a subscriber when an assignment replaces a to-many relation', () => {
    const remult = new Remult(new InMemoryDataProvider())
    const parent = remult.repo(parentWithChildren).create({ id: 1 })
    const changes = changesOf((listener) =>
      parent.$.children.subscribe(listener),
    )

    parent.children = [remult.repo(childOfParent).create({ id: 1 })]

    expect(changes.count).toBe(1)
    expect(parent.children.length).toBe(1)
  })

  it('skips a subscriber when an assignment writes a field its own value', () => {
    const remult = new Remult(new InMemoryDataProvider())
    const row = remult.repo(myEntity).create({ title: 'a' })
    const changes = changesOf((listener) => row.$.title.subscribe(listener))

    row.title = 'a'

    expect(changes.count).toBe(0)
  })

  it('skips a subscriber and keeps the old date when an assignment writes an equal date', () => {
    const remult = new Remult(new InMemoryDataProvider())
    const row = remult
      .repo(entityWithDate)
      .create({ when: new Date('2024-01-01T00:00:00Z') })
    const before = row.when
    const changes = changesOf((listener) => row.$.when.subscribe(listener))

    row.when = new Date('2024-01-01T00:00:00Z')

    expect(changes.count).toBe(0)
    expect(row.when).toBe(before)
  })

  it('notifies a subscriber when an assignment writes a field a new value', () => {
    const remult = new Remult(new InMemoryDataProvider())
    const row = remult.repo(myEntity).create({ title: 'a' })
    const changes = changesOf((listener) => row.$.title.subscribe(listener))

    row.title = 'b'

    expect(changes.count).toBe(1)
  })

  it('does not serialize an equal-looking date when nothing subscribes', () => {
    const remult = new Remult(new InMemoryDataProvider())
    const row = remult
      .repo(entityWithDate)
      .create({ when: new Date('2024-01-01T00:00:00Z') })
    row.$.when.subscribe(() => {})()
    const stringify = vi.spyOn(JSON, 'stringify')

    row.when = new Date('2024-01-01T00:00:00Z')

    expect(stringify).not.toHaveBeenCalled()
    stringify.mockRestore()
  })

  it('keeps an unloaded to-many relation out of Object.keys', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    await remult.repo(parentWithChildren).insert({ id: 1 })
    const parent = (await remult.repo(parentWithChildren).findFirst())!

    parent._.subscribe(() => {})

    expect(Object.keys(parent)).not.toContain('children')
  })
})

describe('Remult.batchRefChanges', () => {
  // Records each field change, and whether it came inside a batch.
  const batched = () => {
    const changes: { field: string; inBatch: boolean }[] = []
    let inBatch = false
    Remult.batchRefChanges = (run) => {
      inBatch = true
      run()
      inBatch = false
    }
    const listen = (row: entityWithTwoFields) => {
      for (const field of row.$.toArray())
        field.subscribe(() =>
          changes.push({ field: field.metadata.key, inBatch }),
        )
    }
    return { changes, listen }
  }

  afterEach(() => {
    Remult.batchRefChanges = undefined
  })

  it('wraps the writes that load a row', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    const row = await remult
      .repo(entityWithTwoFields)
      .insert({ id: 1, a: 'a', b: 'b' })
    const { changes, listen } = batched()
    listen(row)
    row.a = 'changed a'
    row.b = 'changed b'
    changes.length = 0

    row._.undoChanges()

    expect(changes.filter((change) => !change.inBatch)).toEqual([])
    expect(changes.map((change) => change.field)).toEqual(
      expect.arrayContaining(['a', 'b']),
    )
  })

  it('leaves a write from the app alone', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    const row = remult.repo(entityWithTwoFields).create({ id: 1 })
    const { changes, listen } = batched()
    listen(row)

    row.a = 'a'

    expect(changes).toEqual([{ field: 'a', inBatch: false }])
  })
})

describe('test remult', () => {
  let remult: Remult
  let observed = false
  let changed = false
  beforeEach(() => {
    remult = new Remult()
    remult.user = { id: '1', name: '123', roles: ['admin'] }
    observed = false
    changed = false
    remult.subscribeAuth({
      reportObserved: () => (observed = true),
      reportChanged: () => (changed = true),
    })
  })
  it('test user', () => {
    expect(observed).toBe(false)
    expect(changed).toBe(false)
    remult.user = { id: '2', name: '123', roles: ['admin'] }
    expect(observed).toBe(false)
    expect(changed).toBe(true)
  })
  it('test user', () => {
    var z = remult.user!.id
    expect(observed).toBe(true)
  })
  it('test authenticated', () => {
    expect(remult.authenticated()).toBe(true)
    expect(observed).toBe(true)
  })
  it('test isAllowed', () => {
    expect(remult.isAllowed('admin')).toBe(true)
    expect(observed).toBe(true)
  })
  it('test undefined', () => {
    remult.user = undefined
    expect(observed).toBe(false)
    expect(changed).toBe(true)
    expect(remult.authenticated()).toBe(false)
    expect(observed).toBe(true)
  })
})
let entityRefInitCount = 0
@Entity('theEntity', {
  allowApiCrud: true,
  entityRefInit: () => entityRefInitCount++,
})
class myEntity extends EntityBase {
  @Fields.string({
    validate: Validators.required,
  })
  title: string = ''
}

@Entity('entityWithManyToOne', {
  allowApiCrud: true,
})
class entityWithManyToOne extends EntityBase {
  @Fields.number()
  id: number = 0
  @Field(() => myEntity)
  entity?: myEntity
}

@Entity('entityWithDate')
class entityWithDate extends EntityBase {
  @Fields.date()
  when = new Date()
}

@Entity('parentWithChildren')
class parentWithChildren extends EntityBase {
  @Fields.integer()
  id = 0
  @Relations.toMany(() => childOfParent, 'parentId')
  children?: childOfParent[]
}

@Entity('childOfParent')
class childOfParent extends EntityBase {
  @Fields.integer()
  id = 0
  @Fields.integer()
  parentId = 0
}

@Entity('entityWithTwoFields')
class entityWithTwoFields extends EntityBase {
  @Fields.integer()
  id = 0
  @Fields.string()
  a = ''
  @Fields.string()
  b = ''
}
