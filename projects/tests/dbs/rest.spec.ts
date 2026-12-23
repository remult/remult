import { expect, it, beforeEach, describe, afterEach } from 'vitest'
import type { DataProvider } from '../../core'
import {
  Entity,
  Fields,
  Filter,
  ForbiddenError,
  InMemoryDataProvider,
  Remult,
  getEntityRef,
} from '../../core'
import type { ClassType } from '../../core/classType'
import { DataApi, type DataApiResponse } from '../../core/src/data-api'
import { allDbTests } from './shared-tests'
import { entity } from '../tests/dynamic-classes'
import {
  AsyncLock,
  TestApiDataProvider,
} from '../../core/server/test-api-data-provider.js'

describe('Rest', () => {
  var db: DataProvider
  let remult: Remult
  let serverRemult: Remult
  function repo(entity: ClassType<any>) {
    return remult.repo(entity)
  }
  function repoServer(entity: ClassType<any>) {
    return serverRemult.repo(entity)
  }
  beforeEach(() => {
    serverRemult = new Remult()
    serverRemult.dataProvider = new InMemoryDataProvider()
    db = TestApiDataProvider({
      dataProvider: serverRemult.dataProvider,
    })
    // A hack to workaround the fact that the test `Test unique Validation` uses the external remult to count in a the field validation
    AsyncLock.enabled = false
    remult = new Remult()
    remult.dataProvider = db
  })
  afterEach(() => {
    AsyncLock.enabled = true
  })
  allDbTests(
    {
      getDb() {
        return db
      },
      getRemult() {
        return remult
      },
      createEntity: async (entity) => remult.repo(entity),
    },
    {
      excludeTransactions: true,
      excludeLiveQuery: true,
    },
  )
  it('test api allowed', async () => {
    const task = entity('tasks', {
      id: Fields.integer(),
      title: Fields.string({ includeInApi: false }),
      done: Fields.boolean(),
    })
    await repoServer(task).insert({ id: 1, title: 'hello', done: false })
    expect(await repo(task).findFirst()).toMatchInlineSnapshot(`
      tasks {
        "done": false,
        "id": 1,
      }
    `)
  })
  it('test api allowed with condition', async () => {
    const task = entity('tasks', {
      id: Fields.integer(),
      title: Fields.string({
        includeInApi: (t?: { id: number }) => t!.id == 1,
      }),
      done: Fields.boolean(),
    })
    await repoServer(task).insert([
      { id: 1, title: 'hello', done: false },
      { id: 2, title: 'hello', done: false },
    ])
    expect(await repo(task).find()).toMatchInlineSnapshot(`
      [
        tasks {
          "done": false,
          "id": 1,
          "title": "hello",
        },
        tasks {
          "done": false,
          "id": 2,
        },
      ]
    `)
  })
  it('test api allowed only for new rows', async () => {
    const task = entity(
      'tasks',
      {
        id: Fields.integer(),
        title: Fields.string({ includeInApi: (t) => getEntityRef(t).isNew() }),
        done: Fields.boolean(),
      },
      { allowApiInsert: true },
    )
    await repo(task).insert({ id: 1, title: 'hello', done: false })

    expect(await repo(task).find()).toMatchInlineSnapshot(`
      [
        tasks {
          "done": false,
          "id": 1,
        },
      ]
    `)
    expect(await repoServer(task).find()).toMatchInlineSnapshot(`
      [
        tasks {
          "done": false,
          "id": 1,
          "title": "hello",
        },
      ]
    `)
  })
  it('test forbidden on saving', async () => {
    const task = entity(
      'tasks',
      {
        id: Fields.integer(),
        title: Fields.string(),
        done: Fields.boolean(),
      },
      {
        allowApiCrud: true,
        saving: () => {
          throw new ForbiddenError('field title is not allowed to update')
        },
      },
    )

    await expect(repo(task).insert({ id: 1, title: 'world' })).rejects
      .toThrowErrorMatchingInlineSnapshot(`
      {
        "httpStatusCode": 403,
        "message": "field title is not allowed to update",
      }
    `)
  })
  it('test forbidden on apiPreprocessFilter', async () => {
    const task = entity(
      'tasks',
      {
        id: Fields.integer(),
        title: Fields.string(),
        done: Fields.boolean(),
      },
      {
        allowApiCrud: true,
        apiPreprocessFilter: async (filter, { getFilterPreciseValues }) => {
          const info = await getFilterPreciseValues()
          if (!info.done) {
            throw new ForbiddenError('You must specify a done filter')
          }
          return filter
        },
      },
    )
    expect(
      await repo(task).find({ where: { done: true } }),
    ).toMatchInlineSnapshot('[]')
    expect(await repoServer(task).find({})).toMatchInlineSnapshot('[]')
    await expect(() => repo(task).find({})).rejects
      .toThrowErrorMatchingInlineSnapshot(`
      {
        "httpStatusCode": 403,
        "message": "You must specify a done filter",
      }
    `)
  })
  it('test forbidden on apiPreprocessFilter', async () => {
    const task = entity(
      'tasks',
      {
        id: Fields.integer(),
        title: Fields.string(),
        done: Fields.boolean(),
      },
      {
        allowApiCrud: true,
        backendPreprocessFilter: async (filter, { getFilterPreciseValues }) => {
          const preciseValues = await getFilterPreciseValues()
          if (!preciseValues.done) {
            throw new ForbiddenError('You must specify a done filter')
          }
          return filter
        },
      },
    )
    expect(
      await repoServer(task).find({ where: { done: true } }),
    ).toMatchInlineSnapshot('[]')
    await expect(() =>
      repoServer(task).find({}),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: You must specify a done filter]`,
    )
  })
  it('client update should not delete includeInApi:false fields', async () => {
    @Entity('users_include_in_api_false', { allowApiCrud: true })
    class User {
      @Fields.integer()
      id = 0
      @Fields.string()
      name = ''
      @Fields.string({
        dbName: 'password',
        includeInApi: false,
      })
      realStoredPassword = 'SHOULD_NOT_APPEAR'
    }
    await repoServer(User).insert({
      id: 1,
      name: 'noam',
      realStoredPassword: 'secret',
    })
    const user = (await repo(User).findId(1))!
    expect(user).toMatchInlineSnapshot(`
      User {
        "id": 1,
        "name": "noam",
      }
    `)
    getEntityRef(user).subscribe(() => {})
    user.name = 'updated'
    await repo(User).save(user)
    expect(user).toMatchInlineSnapshot(`
      User {
        "id": 1,
        "name": "updated",
        "realStoredPassword": undefined,
      }
    `)
    expect((await repoServer(User).findId(1))!.realStoredPassword).toBe(
      'secret',
    )
  })
  it('aggregate sould match count when using or', async () => {
    @Entity('tasks_123', {
      allowApiCrud: true,
    })
    class Task {
      @Fields.integer()
      id = 0
    }
    const repo = await remult.repo(Task)
    await repo.insert([1, 2, 3, 4].map((id) => ({ id })))
    let r = await repo
      .query({
        aggregate: {},
        where: {
          $or: [{ id: 1 }, { id: 2 }],
        },
      })
      .paginator()
    expect(r.aggregates.$count).toBe(r.items.length)
  })
  describe('apiPreprocessFilter on every api path', () => {
    const paths: Record<string, (api: DataApi, res: DataApiResponse) => any> = {
      get: (api, res) => api.get(res, 2),
      put: (api, res) => api.put(res, request(), 2, { title: 'changed' }),
      delete: (api, res) => api.delete(res, 2),
      'updateMany all': (api, res) =>
        api.httpPost(
          res,
          request('updateMany'),
          { where: 'all', set: { title: 'changed' } },
          async () => ({}),
        ),
      'deleteMany all': (api, res) =>
        api.httpPost(
          res,
          request('deleteMany'),
          { where: 'all' },
          async () => ({}),
        ),
    }
    function request(action?: string) {
      return { get: (key: string) => (key === '__action' ? action : undefined) }
    }
    async function run(
      path: string,
      apiPreprocessFilter: (filter: any) => any,
    ) {
      const task = entity(
        'tasks',
        {
          id: Fields.integer(),
          tenant: Fields.string(),
          title: Fields.string(),
        },
        { allowApiCrud: true, apiPreprocessFilter },
      )
      const r = repoServer(task)
      await r.insert([
        { id: 1, tenant: 'a', title: 'original' },
        { id: 2, tenant: 'b', title: 'original' },
      ])
      let result: any[] = []
      const response = new Proxy({} as DataApiResponse, {
        get:
          (_, name) =>
          (...args: any[]) => {
            result = [name, ...args]
          },
      })
      await paths[path](new DataApi(r, serverRemult), response)
      return { result, tenantB: await r.findId(2) }
    }
    it.each(Object.keys(paths))(
      '%s is forbidden when it throws',
      async (path) => {
        const { result, tenantB } = await run(path, () => {
          throw new ForbiddenError('not allowed')
        })
        expect(result).toEqual(['forbidden', 'not allowed'])
        expect(tenantB).toMatchObject({ tenant: 'b', title: 'original' })
      },
    )
    it.each(Object.keys(paths))('%s is narrowed by it', async (path) => {
      const { result, tenantB } = await run(path, (filter) => ({
        $and: [filter, { tenant: 'a' }],
      }))
      expect(result).toEqual(
        path === 'updateMany all'
          ? ['success', { updated: 1 }]
          : path === 'deleteMany all'
            ? ['success', { deleted: 1 }]
            : ['notFound'],
      )
      expect(tenantB).toMatchObject({ tenant: 'b', title: 'original' })
    })
    it('cannot lose the id condition', async () => {
      const { result } = await run('get', (filter) => {
        delete filter.id
        filter.tenant = 'a'
        return filter
      })
      expect(result).toEqual(['notFound'])
    })
  })
})
