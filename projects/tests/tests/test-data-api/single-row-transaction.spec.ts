import { describe, expect, it } from 'vitest'
import { Entity, Fields, InMemoryDataProvider, Remult } from '../../../core'
import { DataApi } from '../../../core/src/data-api'
import { TestDataApiRequest, TestDataApiResponse } from '../TestDataApiResponse'

// A hook writes a log row, then a later hook throws, so the request fails.
const setup = async () => {
  const remult = new Remult(new InMemoryDataProvider())

  @Entity('singleRowLogs')
  class Log {
    @Fields.integer()
    id = 0
  }

  @Entity<Item>('singleRowItems', {
    allowApiCrud: true,
    saving: async (item) => {
      if (item.title === 'boom') await remult.repo(Log).insert({ id: 1 })
    },
    saved: async (item) => {
      if (item.title === 'boom') throw new Error('saved failed')
    },
    deleting: async () => {
      await remult.repo(Log).insert({ id: 1 })
    },
    deleted: async () => {
      throw new Error('deleted failed')
    },
  })
  class Item {
    @Fields.integer()
    id = 0
    @Fields.string()
    title = ''
  }

  const api = new DataApi(remult.repo(Item), remult)
  const response = new TestDataApiResponse()
  const errors: any[] = []
  response.error = async (data: any) => {
    errors.push(data)
  }
  return { remult, Item, Log, api, response, errors }
}

describe('a single-row request and what its hooks write share one transaction', () => {
  it('rolls back what the deleting hook wrote when a later hook throws', async () => {
    const { remult, Item, Log, api, response, errors } = await setup()
    await remult.repo(Item).insert({ id: 1, title: 'a' })

    await api.delete(response, 1)

    expect(errors).toHaveLength(1)
    expect(await remult.repo(Log).count()).toBe(0)
    expect(await remult.repo(Item).count()).toBe(1)
  })

  it('rolls back what the saving hook wrote when a PUT fails in saved', async () => {
    const { remult, Item, Log, api, response, errors } = await setup()
    await remult.repo(Item).insert({ id: 1, title: 'a' })

    await api.put(response, new TestDataApiRequest(), 1, { title: 'boom' })

    expect(errors).toHaveLength(1)
    expect(await remult.repo(Log).count()).toBe(0)
    expect((await remult.repo(Item).findFirst({ id: 1 }))?.title).toBe('a')
  })

  it('rolls back what the saving hook wrote when a single POST fails in saved', async () => {
    const { remult, Item, Log, api } = await setup()

    await expect(
      api.post({ id: 1, title: 'boom' }, new TestDataApiRequest()),
    ).rejects.toThrow('saved failed')

    expect(await remult.repo(Log).count()).toBe(0)
    expect(await remult.repo(Item).count()).toBe(0)
  })
})
