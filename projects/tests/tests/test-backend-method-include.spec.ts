import { describe, expect, it } from 'vitest'
import {
  BackendMethod,
  Entity,
  Fields,
  InMemoryDataProvider,
  Relations,
  Remult,
  getEntityRef,
} from '../../core'
import { createRemultServer } from '../../core/server'

@Entity('includeShelves', { allowApiCrud: true })
class Shelf {
  @Fields.integer()
  id = 0
  @Fields.integer()
  bookCount = 0
  @Fields.string()
  label = ''
  @Relations.toMany<Shelf, Book>(() => Book, 'shelfId')
  books?: Book[]

  @BackendMethod({ allowed: true, include: { books: true } })
  async countBooks(this: Shelf) {
    this.bookCount = this.books!.length
    await getEntityRef(this).save()
    return this.bookCount
  }
}

@Entity('includeBooks', { allowApiCrud: true })
class Book {
  @Fields.integer()
  id = 0
  @Fields.integer()
  shelfId = 0
}

describe('BackendMethod include on an instance method', () => {
  const shelved = async () => {
    const remult = new Remult(new InMemoryDataProvider())
    await remult.repo(Shelf).insert({ id: 1 })
    return remult
  }

  it('over HTTP, reads a to-many the client never sent', async () => {
    const remult = await shelved()
    await remult.repo(Book).insert([
      { id: 1, shelfId: 1 },
      { id: 2, shelfId: 1 },
    ])

    const handled = await createRemultServer<any>({
      entities: [Shelf, Book],
      dataProvider: remult.dataProvider,
      logApiEndPoints: false,
    }).handle({
      url: '/api/includeShelves/countBooks',
      method: 'POST',
      body: {
        args: [],
        rowInfo: { id: 1, data: {}, isNewRow: false, wasChanged: false },
      },
    })

    expect(handled?.statusCode).toEqual(200)
    expect(await remult.repo(Shelf).findIdOrThrow(1)).toMatchObject({
      bookCount: 2,
    })
  })

  it('in-process, reads a child saved after the caller loaded its model', async () => {
    const remult = await shelved()
    const shelf = await remult
      .repo(Shelf)
      .findIdOrThrow(1, { include: { books: true } })
    await remult.repo(Book).insert({ id: 1, shelfId: 1 })

    expect(await shelf.countBooks()).toEqual(1)
  })

  it("in-process, gives the caller's model the fields the method saved", async () => {
    const remult = await shelved()
    const shelf = await remult
      .repo(Shelf)
      .findIdOrThrow(1, { include: { books: true } })
    await remult.repo(Book).insert({ id: 1, shelfId: 1 })

    await shelf.countBooks()

    expect(shelf.bookCount).toEqual(1)
    expect(getEntityRef(shelf).wasChanged()).toBe(false)
  })

  it("in-process, drops the caller's unsaved edit", async () => {
    const remult = await shelved()
    const shelf = await remult
      .repo(Shelf)
      .findIdOrThrow(1, { include: { books: true } })
    shelf.label = 'unsaved'

    await shelf.countBooks()

    expect(shelf.label).toEqual('')
    expect(await remult.repo(Shelf).findIdOrThrow(1)).toMatchObject({
      label: '',
    })
  })
})
