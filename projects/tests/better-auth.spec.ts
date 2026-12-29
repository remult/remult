import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { BetterAuthOptions } from 'better-auth'
import type { CleanedWhere } from 'better-auth/adapters'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  Entity,
  Fields,
  InMemoryDataProvider,
  Remult,
  SqlDatabase,
  type ClassType,
  type DataProvider,
} from '../core'
import { remultAdapter } from '../core/module/better-auth'
import {
  NodeSqliteDataProvider,
  type NodeSqliteDatabase,
} from '../core/remult-node-sqlite.js'
import { createPostgresConnection } from '../core/postgres'

const require = createRequire(import.meta.url)
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number)
const supportsNodeSqlite =
  nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 5)
const REGEX_REMULT_IMPORT = /from 'remult'/

const OPTIONS = {
  secret: 'test-secret-that-is-long-enough-for-better-auth',
  baseURL: 'http://localhost:3000',
  user: { fields: { email: 'email_address' } },
  emailAndPassword: { enabled: true },
} satisfies BetterAuthOptions

const tmpDir = path.resolve('./tmp/better-auth-spec')
const schemaFile = path.join(tmpDir, 'auth-schema.ts')
mkdirSync(tmpDir, { recursive: true })
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }))

async function schemaFor(options: BetterAuthOptions, singular = false) {
  const adapter = remultAdapter({ authEntities: {}, singular })(options)
  return (await adapter.createSchema!(options, schemaFile)).code
}

async function generateEntities(singular = false) {
  const file = path.join(tmpDir, `entities${singular ? '-singular' : ''}.ts`)
  const corePath = path.resolve('./projects/core/index.ts')
  const code = await schemaFor(OPTIONS, singular)
  writeFileSync(file, code.replace(REGEX_REMULT_IMPORT, `from '${corePath}'`))
  return (await import(file)).authEntities as Record<string, ClassType<unknown>>
}

describe('better-auth generated schema', () => {
  test('entities, relations and Roles_Auth kept once it exists', async () => {
    const rolesFile = path.join(tmpDir, 'Roles_Auth.ts')
    const code = await schemaFor(OPTIONS)
    expect(code).toContain(
      "@Relations.toOne<Session, User>(() => User, 'userId')",
    )
    expect(code).toContain(
      'export const authEntities = { User, Session, Account, Verification }',
    )
    expect(code).toContain("import { Roles_Auth } from './Roles_Auth.js'")
    expect(readFileSync(rolesFile, 'utf8')).toContain('Auth.Admin')

    writeFileSync(rolesFile, 'export const Roles_Auth = { Mine: "mine" }')
    await schemaFor(OPTIONS)
    expect(readFileSync(rolesFile, 'utf8')).toContain('Mine')
    // the other tests import the generated entities, which need Auth_Admin
    rmSync(rolesFile)
    await schemaFor(OPTIONS)
  })

  test('field types, serial ids and references', async () => {
    const code = await schemaFor({
      advanced: { database: { generateId: 'serial' } },
      user: {
        additionalFields: {
          age: { type: 'number', defaultValue: 18 },
          scores: { type: 'number[]' },
          tags: { type: 'string[]' },
          birthday: { type: 'date', required: true },
          lastSeen: { type: 'date', required: false },
          manager: {
            type: 'string',
            references: { model: 'user', field: 'id' },
          },
        },
      },
    })
    for (const expected of [
      '@Fields.autoIncrement(',
      'defaultValue: () => 18',
      'age = 0',
      'scores: number[] = []',
      'tags: string[] = []',
      'birthday = new Date()',
      '@Fields.date({ required: false, allowNull: true,',
      'lastSeen?: Date',
      'managerRef?: User',
    ])
      expect(code).toContain(expected)
  })

  test('unsupported fields throw', async () => {
    const field = (x: object) =>
      schemaFor({ user: { additionalFields: { x: x as { type: 'string' } } } })
    await expect(field({ type: 'nope' })).rejects.toThrow(
      'unsupported type "nope" on User.x',
    )
    await expect(
      field({ type: 'string', references: { model: 'user', field: 'email' } }),
    ).rejects.toThrow('only id is supported')
  })

  test('api exposure: secrets never, user details for the admin', async () => {
    const { User, Session, Account, Verification } = await generateEntities()
    const remult = new Remult(new InMemoryDataProvider())
    const inApi = (entity: ClassType<unknown>, field: string) =>
      remult.repo(entity).metadata.fields.find(field).includedInApi()

    remult.user = { id: '1' }
    expect(inApi(User, 'name')).toBe(true)
    expect(inApi(User, 'createdAt')).toBe(false)

    remult.user = { id: '1', roles: ['Auth.Admin'] }
    expect(inApi(User, 'createdAt')).toBe(true)
    expect(inApi(Account, 'providerId')).toBe(true)
    for (const [entity, field] of [
      [Session, 'token'],
      [Verification, 'identifier'],
      [Verification, 'value'],
      [Account, 'password'],
      [Account, 'accessToken'],
      [Account, 'refreshToken'],
      [Account, 'idToken'],
    ] as const)
      expect(inApi(entity, field)).toBe(false)
  })
})

describe('better-auth adapter', () => {
  const byId = [{ field: 'id', value: 'u1' }]

  test('unknown model', async () => {
    const adapter = remultAdapter({
      authEntities: {},
      dataProvider: new InMemoryDataProvider(),
    })(OPTIONS)
    await expect(
      adapter.findOne({ model: 'user', where: byId }),
    ).rejects.toThrow('"users" is not in authEntities')
  })

  test('a failing data provider is retried', async () => {
    let calls = 0
    const adapter = remultAdapter({
      authEntities: {},
      dataProvider: async () => {
        calls++
        throw new Error('db down')
      },
    })(OPTIONS)
    for (let i = 0; i < 2; i++)
      await expect(
        adapter.findOne({ model: 'user', where: byId }),
      ).rejects.toThrow('db down')
    expect(calls).toBe(2)
  })

  test('delete rethrows entity errors', async () => {
    @Entity('users', {
      deleting: () => {
        throw new Error('delete refused')
      },
    })
    class User {
      @Fields.string()
      id = ''
    }
    const dataProvider = new InMemoryDataProvider()
    await new Remult(dataProvider).repo(User).insert({ id: 'u1' })
    const adapter = remultAdapter({ authEntities: { User }, dataProvider })(
      OPTIONS,
    )
    await expect(
      adapter.delete({ model: 'user', where: byId }),
    ).rejects.toThrow('delete refused')
  })

  test('singular table names', async () => {
    const authEntities = await generateEntities(true)
    const dataProvider = new InMemoryDataProvider()
    const adapter = remultAdapter({
      authEntities,
      singular: true,
      dataProvider,
    })(OPTIONS)
    await adapter.create({
      model: 'user',
      data: { name: 'a', email: 'a@test.com', emailVerified: false },
    })
    expect(Object.keys(dataProvider.rows)).toEqual(['user'])
  })
})

describe('better-auth memory', () => suite(() => new InMemoryDataProvider()))
describe.skipIf(!supportsNodeSqlite)('better-auth node:sqlite', () =>
  suite(() => {
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (location: string) => NodeSqliteDatabase
    }
    return new SqlDatabase(
      new NodeSqliteDataProvider(new DatabaseSync(':memory:')),
    )
  }),
)
describe.skipIf(!process.env.DATABASE_URL)('better-auth postgres', () =>
  suite(async () => {
    const db = await createPostgresConnection()
    await db.execute(
      'drop table if exists users, sessions, accounts, verifications cascade',
    )
    return db
  }),
)

function suite(createDataProvider: () => DataProvider | Promise<DataProvider>) {
  let adapter: ReturnType<ReturnType<typeof remultAdapter>>
  const names = (rows: { name: string }[]) => rows.map((r) => r.name)
  const sorted = { field: 'name', direction: 'asc' } as const

  beforeAll(async () => {
    const authEntities = await generateEntities()
    const dataProvider = await createDataProvider()
    adapter = remultAdapter({ authEntities, dataProvider })(OPTIONS)
    await dataProvider.ensureSchema?.(
      Object.values(authEntities).map(
        (e) => new Remult(dataProvider).repo(e).metadata,
      ),
    )
    for (let i = 0; i < 10; i++)
      await adapter.create({
        model: 'user',
        data: {
          name: `user ${i}`,
          email: `user${i}@test.com`,
          emailVerified: false,
        },
      })
  })

  test.each([
    { offset: 5, limit: 2 },
    { offset: 4, limit: 2 },
    { offset: 0, limit: 3 },
    { offset: 3, limit: undefined },
  ])('findMany %o', async ({ offset, limit }) => {
    const all = names(await adapter.findMany({ model: 'user', sortBy: sorted }))
    const page = await adapter.findMany<{ name: string }>({
      model: 'user',
      sortBy: sorted,
      offset,
      limit: limit!,
    })
    expect(names(page)).toEqual(
      all.slice(offset, limit ? offset + limit : undefined),
    )
  })

  test('consumeOne deletes and returns the row once', async () => {
    const where = [{ field: 'identifier', value: 'consume-me' }]
    await adapter.create({
      model: 'verification',
      data: {
        identifier: 'consume-me',
        value: 'v',
        expiresAt: new Date(Date.now() + 60_000),
      },
    })
    const consume = () =>
      adapter.consumeOne<{ identifier: string }>({
        model: 'verification',
        where,
      })
    expect((await consume())?.identifier).toBe('consume-me')
    expect(await consume()).toBeNull()
  })

  test('update, delete, updateMany, deleteMany', async () => {
    const where = [{ field: 'email', value: 'user2@test.com' }]
    const update = (name: string) =>
      adapter.update<{ name: string }>({
        model: 'user',
        where,
        update: { name },
      })
    expect((await update('renamed'))?.name).toBe('renamed')
    await adapter.delete({ model: 'user', where })
    expect(await adapter.findOne({ model: 'user', where })).toBeNull()
    expect(await update('x')).toBeNull()

    const user7 = [
      { field: 'name', operator: 'starts_with' as const, value: 'user 7' },
    ]
    expect(
      await adapter.updateMany({
        model: 'user',
        where: user7,
        update: { image: 'img' },
      }),
    ).toBe(1)
    expect(await adapter.deleteMany({ model: 'user', where: user7 })).toBe(1)
  })

  const email = (operator: CleanedWhere['operator'], value: unknown) =>
    ({ field: 'email', operator, value }) as CleanedWhere
  const name = (operator: CleanedWhere['operator'], value: string) =>
    ({ field: 'name', operator, value }) as CleanedWhere
  const or = (value: string) =>
    ({ field: 'email', value, connector: 'OR' }) as CleanedWhere

  // runs after the deletes above: users 0-9 minus 2 and 7
  test.each([
    [[email('ne', 'user1@test.com')], 7],
    [[email('in', ['user1@test.com', 'user3@test.com'])], 2],
    [[email('not_in', ['user1@test.com'])], 7],
    [[email('contains', 'er4@')], 1],
    [[email('starts_with', 'user5')], 1],
    [[email('ends_with', '6@test.com')], 1],
    [[name('gte', 'user 8')], 2],
    [[or('user1@test.com'), or('user3@test.com')], 2],
    [[name('gte', 'user 3'), or('user1@test.com'), or('user3@test.com')], 1],
    [[name('gte', 'user 3'), name('lte', 'user 5')], 3],
  ])('count where %j', async (where, expected) => {
    expect(await adapter.count({ model: 'user', where })).toBe(expected)
  })

  test('unknown operator throws', async () => {
    await expect(
      adapter.count({ model: 'user', where: [email('nope' as 'eq', 'x')] }),
    ).rejects.toThrow('operator "nope" is not supported')
  })
}
