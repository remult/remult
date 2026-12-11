import express from 'express'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import axios from 'axios'
import {
  BackendMethod,
  Entity,
  EntityError,
  Fields,
  InMemoryDataProvider,
  Remult,
  RestDataProvider,
  remult,
  withRemult,
} from '../../core'
import { remultApi } from '../../core/remult-express.js'
import { actionInfo } from '../../core/internals.js'
import { RemultAsyncLocalStorage } from '../../core/src/context.js'

@Entity<Item>('errorStatusItems', {
  allowApiCrud: true,
  saving: (item) => {
    if (item.title === 'throw EntityError')
      throw new EntityError({ message: 'Too long' })
    if (item.title === 'throw string') throw 'Too long'
  },
})
class Item {
  @Fields.autoIncrement()
  id = 0
  @Fields.string()
  title = ''
  @BackendMethod({ allowed: true })
  async touch() {
    return this.title
  }
}

@Entity<PrefilteredItem>('prefilteredItems', {
  allowApiCrud: true,
  apiPrefilter: () => ({ owner: 'ada' }),
})
class PrefilteredItem {
  @Fields.integer()
  id = 0
  @Fields.string()
  owner = ''
  @Fields.boolean()
  touched = false
  @BackendMethod({ allowed: true })
  async touch() {
    this.touched = true
    await remult.repo(PrefilteredItem).save(this)
  }
}

describe('defaultErrorStatus', () => {
  const port = 3016
  const dataProvider = new InMemoryDataProvider()
  const api = remultApi({
    entities: [Item, PrefilteredItem],
    dataProvider,
    defaultErrorStatus: 500,
  })
  let close: () => Promise<void>

  beforeAll(async () => {
    const app = express()
    app.use(api)
    await new Promise<void>((res) => {
      const connection = app.listen(port, () => res())
      close = () => new Promise((res) => connection.close(() => res()))
    })
  })
  afterAll(async () => {
    RemultAsyncLocalStorage.disable()
    await close()
  })

  const asClient = (what: () => Promise<void>) =>
    withRemult(async () => {
      remult.dataProvider = new RestDataProvider(() => remult.apiClient)
      remult.apiClient.httpClient = axios
      remult.apiClient.url = `http://127.0.0.1:${port}/api`
      actionInfo.runningOnServer = false
      await what()
    })

  it('applies to an Error from a failing database', () =>
    asClient(async () => {
      const original = dataProvider.getEntityDataProvider.bind(dataProvider)
      dataProvider.getEntityDataProvider = (entity) => {
        const result = original(entity)
        result.find = async () => {
          throw new Error('Connection terminated unexpectedly')
        }
        return result
      }
      try {
        await expect(remult.repo(Item).find()).rejects.toMatchObject({
          message: 'Connection terminated unexpectedly',
          httpStatusCode: 500,
        })
      } finally {
        dataProvider.getEntityDataProvider = original
      }
    }))

  it('leaves an EntityError at 400', () =>
    asClient(async () => {
      await expect(
        remult.repo(Item).insert({ title: 'throw EntityError' }),
      ).rejects.toMatchObject({ message: 'Too long', httpStatusCode: 400 })
    }))

  it('leaves a thrown string at 400', () =>
    asClient(async () => {
      await expect(
        remult.repo(Item).insert({ title: 'throw string' }),
      ).rejects.toMatchObject({ message: 'Too long', httpStatusCode: 400 })
    }))

  it('leaves a backend method on a deleted row at 400', () =>
    asClient(async () => {
      const item = await remult.repo(Item).insert({ title: 'a' })
      await new Remult(dataProvider)
        .repo(Item)
        .deleteMany({ where: { id: item.id } })
      await expect(item.touch()).rejects.toMatchObject({
        message: 'Not found',
        httpStatusCode: 404,
      })
    }))

  describe('a backend method on an entity with a function apiPrefilter', () => {
    const touched = async () =>
      (
        await new Remult(dataProvider).repo(PrefilteredItem).find({
          orderBy: { id: 'asc' },
        })
      ).map((row) => row.touched)

    beforeEach(async () => {
      const repo = new Remult(dataProvider).repo(PrefilteredItem)
      await repo.deleteMany({ where: { id: { $gt: 0 } } })
      await repo.insert([
        { id: 1, owner: 'ada' },
        { id: 2, owner: 'bob' },
      ])
    })

    it('runs on a row the prefilter reaches', () =>
      asClient(async () => {
        const row = remult
          .repo(PrefilteredItem)
          .fromJson({ id: 1, owner: 'ada' }, false)
        await row.touch()
        expect(await touched()).toEqual([true, false])
      }))

    it('answers 404 for a row the prefilter hides', () =>
      asClient(async () => {
        const row = remult
          .repo(PrefilteredItem)
          .fromJson({ id: 2, owner: 'bob' }, false)
        await expect(row.touch()).rejects.toMatchObject({
          message: 'Not found',
          httpStatusCode: 404,
        })
        expect(await touched()).toEqual([false, false])
      }))

    it('answers 400 for an id that matches several rows', () =>
      asClient(async () => {
        dataProvider.rows['prefilteredItems'].push({
          id: 1,
          owner: 'ada',
          touched: false,
        })
        const row = remult
          .repo(PrefilteredItem)
          .fromJson({ id: 1, owner: 'ada' }, false)
        await expect(row.touch()).rejects.toMatchObject({
          message: 'too many matches',
          httpStatusCode: 400,
        })
      }))
  })
})
