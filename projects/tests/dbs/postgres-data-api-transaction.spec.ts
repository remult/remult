import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Entity, Fields, Remult, SqlDatabase, dbNamesOf } from '../../core'
import { createPostgresConnection } from '../../core/postgres'
import { DataApi } from '../../core/src/data-api'
import {
  TestDataApiRequest,
  TestDataApiResponse,
} from '../tests/TestDataApiResponse'

let remult: Remult

@Entity<Item>('pg_tx_items', {
  allowApiCrud: true,
  saved: async (item) => {
    if (item.title === 'swallow')
      try {
        await SqlDatabase.getDb(remult.dataProvider).execute(
          'select * from pg_tx_missing_table',
        )
      } catch {}
    if (item.title === 'boom' && item.id === 2) throw new Error('saved failed')
  },
})
class Item {
  @Fields.integer()
  id = 0
  @Fields.string()
  title = ''
}

const postgresConnection = process.env.DATABASE_URL
describe.skipIf(!postgresConnection)('Postgres DataApi transactions', () => {
  let db: SqlDatabase
  let api: DataApi<Item>
  let response: TestDataApiResponse
  let result: any
  let failed: any

  beforeAll(async () => {
    db = await createPostgresConnection()
  })
  beforeEach(async () => {
    remult = new Remult(db)
    const repo = remult.repo(Item)
    await db.execute(
      'drop table if exists ' +
        (await dbNamesOf(repo.metadata, db.wrapIdentifier)).$entityName,
    )
    await db.ensureSchema([repo.metadata])
    api = new DataApi(repo, remult)
    response = new TestDataApiResponse()
    result = undefined
    failed = undefined
    response.success = (data) => (result = data)
    response.error = (data) => (failed = data)
  })

  it('upsert inserts a missing row', async () => {
    await api.upsertMany(response, new TestDataApiRequest(), [
      { where: { id: 1 }, set: { title: 'a' } },
    ])
    expect(failed).toBeUndefined()
    expect(result).toEqual([{ id: 1, title: 'a' }])
    expect(await remult.repo(Item).count()).toBe(1)
  })

  it('a PUT fails when a hook swallowed an SQL error, instead of answering a row it did not save', async () => {
    await remult.repo(Item).insert({ id: 1, title: 'a' })
    await api.put(response, new TestDataApiRequest(), 1, { title: 'swallow' })
    expect(failed).toBeDefined()
    expect(result).toBeUndefined()
    expect((await remult.repo(Item).findId(1))?.title).toBe('a')
  })

  it('updateMany answers an error, not a count, when a hook swallowed an SQL error', async () => {
    await remult.repo(Item).insert({ id: 1, title: 'a' })
    await api.updateManyImplementation(response, new TestDataApiRequest(), {
      where: { id: 1 },
      set: { title: 'swallow' },
    })
    expect(failed).toBeDefined()
    expect(result).toBeUndefined()
    expect((await remult.repo(Item).findId(1))?.title).toBe('a')
  })

  it('upsert keeps the matching row when a hook swallowed an SQL error', async () => {
    await remult.repo(Item).insert({ id: 1, title: 'a' })
    await expect(
      api.upsertMany(response, new TestDataApiRequest(), [
        { where: { id: 1 }, set: { title: 'swallow' } },
      ]),
    ).rejects.toThrow()
    expect(result).toBeUndefined()
    expect((await remult.repo(Item).findId(1))?.title).toBe('a')
  })

  it('updateMany rolls back the rows it updated when a later hook throws', async () => {
    await remult.repo(Item).insert([
      { id: 1, title: 'a' },
      { id: 2, title: 'b' },
    ])
    await api.updateManyImplementation(response, new TestDataApiRequest(), {
      where: { id: { $in: [1, 2] } },
      set: { title: 'boom' },
    })
    expect(failed).toBeDefined()
    expect(
      (await remult.repo(Item).find({ orderBy: { id: 'asc' } })).map(
        (x) => x.title,
      ),
    ).toEqual(['a', 'b'])
  })

  it('an array POST inserts nothing when a hook throws', async () => {
    await expect(
      api.post(
        [
          { id: 1, title: 'boom' },
          { id: 2, title: 'boom' },
        ],
        new TestDataApiRequest(),
      ),
    ).rejects.toThrow('saved failed')
    expect(await remult.repo(Item).count()).toBe(0)
  })
})
