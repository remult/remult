import express from 'express'
import Database from 'better-sqlite3'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { remultApi } from '../../core/remult-express.js'
import { BetterSqlite3DataProvider } from '../../core/remult-better-sqlite3.js'
import {
  Allow,
  Entity,
  Fields,
  InMemoryDataProvider,
  SqlDatabase,
  remult,
  repo,
  withRemult,
  type DataProvider,
} from '../../core/index.js'
import { RemultAsyncLocalStorage } from '../../core/src/context.js'

@Entity<Note>('notes', {
  allowApiCrud: Allow.authenticated,
  apiPrefilter: () => ({ owner: remult.user!.id }),
})
class Note {
  @Fields.string() id = ''
  @Fields.string() owner = ''
  @Fields.string() title = ''
}

// docs/access-control.md "Authorization on Specific Rows"
@Entity<Task>('tasks', {
  allowApiRead: true,
  allowApiUpdate: (task) => task!.owner == remult.user?.id,
})
class Task {
  @Fields.string() id = ''
  @Fields.string() owner = ''
  @Fields.string() title = ''
}

// write-only: a contact form, a sign-up list
@Entity<Contact>('contacts', { allowApiRead: false, allowApiInsert: true })
class Contact {
  @Fields.string() email = ''
  @Fields.string() phone = ''
}

const entities = [Note, Task, Contact]

const providers: [string, () => DataProvider][] = [
  ['memory', () => new InMemoryDataProvider()],
  [
    'sqlite',
    () =>
      new SqlDatabase(new BetterSqlite3DataProvider(new Database(':memory:'))),
  ],
]

describe.sequential.each(providers)('data api checks (%s)', (_, makeDp) => {
  let base = ''
  let close = async () => {}
  let dp: DataProvider

  beforeAll(async () => {
    dp = makeDp()
    const api = remultApi({
      entities,
      dataProvider: dp,
      ensureSchema: true,
      getUser: async (req) => {
        const id = req.headers['x-user'] as string | undefined
        return id ? { id } : undefined
      },
    })
    const app = express()
    app.use(api)
    await new Promise<void>((res) => {
      const server = app.listen(0, () => res())
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
      close = () => new Promise((r) => server.close(() => r()))
    })
  })
  afterAll(async () => {
    RemultAsyncLocalStorage.disable()
    await close()
  })

  async function call(
    method: string,
    path: string,
    user: string | undefined,
    body?: unknown,
  ) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(user ? { 'x-user': user } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    return { status: res.status, data: text ? JSON.parse(text) : undefined }
  }

  beforeEach(async () => {
    await withRemult(
      async () => {
        await dp.ensureSchema?.(entities.map((e) => repo(e as any).metadata))
        await repo(Note).deleteMany({ where: 'all' })
        await repo(Task).deleteMany({ where: 'all' })
        await repo(Task).insert({ id: 'b1', owner: 'bob', title: 'bob task' })
        await repo(Contact).deleteMany({ where: 'all' })
        await repo(Contact).insert({ email: 'bob@x.io', phone: '+33 6 12' })
        await repo(Note).insert([
          { id: 'a1', owner: 'alice', title: 'alice note' },
          { id: 'b1', owner: 'bob', title: 'bob note' },
          { id: 'b2', owner: 'bob', title: 'bob note 2' },
        ])
      },
      { dataProvider: dp },
    )
  })

  const bobTitles = async () =>
    (await call('GET', '/notes', 'bob')).data.map((x: any) => x.title)

  it('deleteMany where "all" keeps the apiPrefilter', async () => {
    const r = await call('POST', '/notes?__action=deleteMany', 'alice', {
      where: 'all',
    })
    expect(r).toEqual({ status: 200, data: { deleted: 1 } })
    expect(await bobTitles()).toEqual(['bob note', 'bob note 2'])
  })

  it('updateMany where "all" keeps the apiPrefilter', async () => {
    const r = await call('POST', '/notes?__action=updateMany', 'alice', {
      where: 'all',
      set: { title: 'new' },
    })
    expect(r).toEqual({ status: 200, data: { updated: 1 } })
    expect(await bobTitles()).toEqual(['bob note', 'bob note 2'])
  })

  it('a row allowApiUpdate also checks the stored row, not only the sent one', async () => {
    const title = await call('PUT', '/tasks/b1', 'alice', { title: 'new' })
    expect(title.status).toBe(403)
    const owner = await call('PUT', '/tasks/b1', 'alice', {
      owner: 'alice',
      title: 'new',
    })
    expect(owner.status).toBe(403)
    expect((await call('GET', '/tasks/b1', 'bob')).data).toMatchObject({
      owner: 'bob',
      title: 'bob task',
    })
    const own = await call('PUT', '/tasks/b1', 'bob', { title: 'renamed' })
    expect(own.status).toBe(200)
  })

  it('upsertMany needs allowApiRead', async () => {
    expect((await call('GET', '/contacts', undefined)).status).toBe(403)
    const r = await call('POST', '/contacts?__action=upsertMany', undefined, [
      { where: { 'email.contains': '@' } },
    ])
    expect(r.status).toBe(403)
    expect(JSON.stringify(r.data)).not.toContain('+33')
  })

  it('upsertMany still works on a readable entity', async () => {
    const r = await call('POST', '/notes?__action=upsertMany', 'alice', [
      { where: { id: 'a1' }, set: { title: 'upserted' } },
    ])
    expect(r.status).toBe(200)
    expect(r.data).toMatchObject([{ id: 'a1', title: 'upserted' }])
  })
})
