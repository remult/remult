import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { BetterAuthOptions } from 'better-auth'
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
import { JsonFileDataProvider } from '../core/server'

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

async function generateEntities(singular: boolean) {
  const adapter = remultAdapter({ authEntities: {}, singular })(OPTIONS)
  const { code } = await adapter.createSchema!(OPTIONS, schemaFile)
  const file = path.join(tmpDir, `entities${singular ? '-singular' : ''}.ts`)
  const corePath = path.resolve('./projects/core/index.ts')
  writeFileSync(file, code.replace(REGEX_REMULT_IMPORT, `from '${corePath}'`))
  const mod = await import(file)
  return mod.authEntities as Record<string, ClassType<unknown>>
}

mkdirSync(tmpDir, { recursive: true })
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }))

describe('better-auth generated schema', () => {
  test('relations point to the foreign key field', async () => {
    const { code } = await remultAdapter({ authEntities: {} })(OPTIONS)
      .createSchema!(OPTIONS, schemaFile)
    expect(code).toContain(
      "@Relations.toOne<Session, User>(() => User, 'userId')",
    )
    expect(code).toContain(
      'export const authEntities = { User, Session, Account, Verification }',
    )
  })

  test('Roles_Auth lives in its own file, kept once it exists', async () => {
    const rolesFile = path.join(tmpDir, 'Roles_Auth.ts')
    rmSync(rolesFile, { force: true })
    const code = await schemaFor(OPTIONS)
    expect(code).toContain("import { Roles_Auth } from './Roles_Auth.js'")
    expect(code).not.toContain('export const Roles_Auth')
    expect(readFileSync(rolesFile, 'utf8')).toContain(
      'Auth_Admin: "Auth.Admin"',
    )

    writeFileSync(rolesFile, 'export const Roles_Auth = { Mine: "mine" }')
    await schemaFor(OPTIONS)
    expect(readFileSync(rolesFile, 'utf8')).toContain('Mine')
    rmSync(rolesFile)
  })

  test('field types and serial ids', async () => {
    const code = await schemaFor({
      advanced: { database: { generateId: 'serial' } },
      user: {
        additionalFields: {
          age: { type: 'number', defaultValue: 18 },
          scores: { type: 'number[]' },
          tags: { type: 'string[]' },
          birthday: { type: 'date' },
        },
      },
    })
    expect(code).toContain('@Fields.autoIncrement(')
    expect(code).toContain('@Fields.integer(')
    expect(code).toContain('defaultValue: () => 18')
    expect(code).toContain('age = 0')
    expect(code).toContain('scores: number[] = []')
    expect(code).toContain('tags: string[] = []')
    expect(code).toContain('birthday = new Date()')
  })

  test('secrets stay out of the api', async () => {
    const { Session, Account, Verification } = await generateEntities(false)
    const remult = new Remult(new InMemoryDataProvider())
    remult.user = { id: '1', roles: ['Auth.Admin'] }
    const inApi = (entity: ClassType<unknown>, field: string) =>
      remult.repo(entity).metadata.fields.find(field).includedInApi()
    expect(inApi(Session, 'token')).toBe(false)
    expect(inApi(Verification, 'identifier')).toBe(false)
    expect(inApi(Verification, 'value')).toBe(false)
    for (const field of ['password', 'accessToken', 'refreshToken', 'idToken'])
      expect(inApi(Account, field)).toBe(false)
    expect(inApi(Account, 'providerId')).toBe(true)
  })

  test('user fields beyond name and image are for the admin', async () => {
    const { User } = await generateEntities(false)
    const remult = new Remult(new InMemoryDataProvider())
    const inApi = (field: string) =>
      remult.repo(User).metadata.fields.find(field).includedInApi()
    remult.user = { id: '1' }
    expect(inApi('name')).toBe(true)
    expect(inApi('createdAt')).toBe(false)
    remult.user = { id: '1', roles: ['Auth.Admin'] }
    expect(inApi('createdAt')).toBe(true)
  })

  test('unsupported fields throw', async () => {
    await expect(
      schemaFor({
        user: { additionalFields: { x: { type: 'nope' as 'string' } } },
      }),
    ).rejects.toThrow('unsupported type "nope" on User.x')
    await expect(
      schemaFor({
        user: {
          additionalFields: {
            x: {
              type: 'string',
              references: { model: 'user', field: 'email' },
            },
          },
        },
      }),
    ).rejects.toThrow('only id is supported')
  })

  test('a reference not ending in Id gets a Ref relation', async () => {
    const code = await schemaFor({
      user: {
        additionalFields: {
          manager: {
            type: 'string',
            references: { model: 'user', field: 'id' },
          },
        },
      },
    })
    expect(code).toContain('managerRef?: User')
  })
})

async function schemaFor(options: BetterAuthOptions) {
  const adapter = remultAdapter({ authEntities: {} })(options)
  return (await adapter.createSchema!(options, schemaFile)).code
}

describe('better-auth adapter errors', () => {
  test('unknown model', async () => {
    const adapter = remultAdapter({
      authEntities: {},
      dataProvider: new InMemoryDataProvider(),
    })(OPTIONS)
    await expect(
      adapter.findOne({ model: 'user', where: [{ field: 'id', value: '1' }] }),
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
    const where = [{ field: 'id', value: '1' }]
    await expect(adapter.findOne({ model: 'user', where })).rejects.toThrow(
      'db down',
    )
    await expect(adapter.findOne({ model: 'user', where })).rejects.toThrow(
      'db down',
    )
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
      adapter.delete({ model: 'user', where: [{ field: 'id', value: 'u1' }] }),
    ).rejects.toThrow('delete refused')
  })
})

describe('better-auth memory', () =>
  suite(false, () => new InMemoryDataProvider()))
describe('better-auth json', () =>
  suite(false, () => new JsonFileDataProvider(path.join(tmpDir, 'json'))))
describe.skipIf(!supportsNodeSqlite)('better-auth node:sqlite', () =>
  suite(false, () => {
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (location: string) => NodeSqliteDatabase
    }
    return new SqlDatabase(
      new NodeSqliteDataProvider(new DatabaseSync(':memory:')),
    )
  }),
)
describe('better-auth memory singular', () =>
  suite(true, () => new InMemoryDataProvider()))
describe.skipIf(!process.env.DATABASE_URL)('better-auth postgres', () =>
  suite(false, async () => {
    const db = await createPostgresConnection()
    await db.execute(
      'drop table if exists users, sessions, accounts, verifications cascade',
    )
    return db
  }),
)

function suite(
  singular: boolean,
  createDataProvider: () => DataProvider | Promise<DataProvider>,
) {
  let adapter: ReturnType<ReturnType<typeof remultAdapter>>

  beforeAll(async () => {
    const authEntities = await generateEntities(singular)
    const dataProvider = await createDataProvider()
    adapter = remultAdapter({ authEntities, singular, dataProvider })(OPTIONS)
    const remult = new Remult(dataProvider)
    await dataProvider.ensureSchema?.(
      Object.values(authEntities).map((e) => remult.repo(e).metadata),
    )
    for (let i = 0; i < 10; i++) {
      await adapter.create({
        model: 'user',
        data: {
          name: `user ${i}`,
          email: `user${i}@test.com`,
          emailVerified: false,
        },
      })
    }
  })

  test('findMany offset not aligned on limit', async () => {
    const all = await adapter.findMany<{ name: string }>({
      model: 'user',
      sortBy: { field: 'name', direction: 'asc' },
    })
    const res = await adapter.findMany<{ name: string }>({
      model: 'user',
      sortBy: { field: 'name', direction: 'asc' },
      offset: 5,
      limit: 2,
    })
    expect(res.map((r) => r.name)).toEqual(all.slice(5, 7).map((r) => r.name))
  })

  test('findMany offset aligned on limit', async () => {
    const all = await adapter.findMany<{ name: string }>({
      model: 'user',
      sortBy: { field: 'name', direction: 'asc' },
    })
    const res = await adapter.findMany<{ name: string }>({
      model: 'user',
      sortBy: { field: 'name', direction: 'asc' },
      offset: 4,
      limit: 2,
    })
    expect(res.map((r) => r.name)).toEqual(all.slice(4, 6).map((r) => r.name))
  })

  test('findMany limit, no offset', async () => {
    expect(await adapter.findMany({ model: 'user', limit: 3 })).toHaveLength(3)
  })

  test('findMany offset, no limit', async () => {
    const all = await adapter.findMany({ model: 'user' })
    const res = await adapter.findMany({ model: 'user', offset: 3 })
    expect(res).toHaveLength(all.length - 3)
  })

  test('maps email to its custom column', async () => {
    const user = await adapter.findOne<{ email: string }>({
      model: 'user',
      where: [{ field: 'email', value: 'user1@test.com' }],
    })
    expect(user?.email).toBe('user1@test.com')
  })

  test('consumeOne deletes and returns the row once', async () => {
    const identifier = `consume-${crypto.randomUUID()}`
    await adapter.create({
      model: 'verification',
      data: {
        identifier,
        value: 'v',
        expiresAt: new Date(Date.now() + 60_000),
      },
    })
    const where = [{ field: 'identifier', value: identifier }]

    const first = await adapter.consumeOne<{ identifier: string }>({
      model: 'verification',
      where,
    })
    expect(first?.identifier).toBe(identifier)
    expect(await adapter.findOne({ model: 'verification', where })).toBeNull()
    expect(
      await adapter.consumeOne({ model: 'verification', where }),
    ).toBeNull()
  })

  test('update and delete by a non-id field', async () => {
    const where = [{ field: 'email', value: 'user2@test.com' }]
    const updated = await adapter.update<{ name: string }>({
      model: 'user',
      where,
      update: { name: 'renamed' },
    })
    expect(updated?.name).toBe('renamed')

    await adapter.delete({ model: 'user', where })
    expect(await adapter.findOne({ model: 'user', where })).toBeNull()
    await adapter.delete({ model: 'user', where })
    expect(
      await adapter.update({ model: 'user', where, update: { name: 'x' } }),
    ).toBeNull()
  })

  test('where operators and OR', async () => {
    const count = (where: Parameters<typeof adapter.count>[0]['where']) =>
      adapter.count({ model: 'user', where })
    expect(
      await count([
        { field: 'email', operator: 'ne', value: 'user1@test.com' },
      ]),
    ).toBe(8)
    expect(
      await count([
        {
          field: 'email',
          operator: 'in',
          value: ['user1@test.com', 'user3@test.com'],
        },
      ]),
    ).toBe(2)
    expect(
      await count([
        { field: 'email', operator: 'not_in', value: ['user1@test.com'] },
      ]),
    ).toBe(8)
    expect(
      await count([{ field: 'email', operator: 'contains', value: 'er4@' }]),
    ).toBe(1)
    expect(
      await count([
        { field: 'email', operator: 'starts_with', value: 'user5' },
      ]),
    ).toBe(1)
    expect(
      await count([
        { field: 'email', operator: 'ends_with', value: '6@test.com' },
      ]),
    ).toBe(1)
    expect(
      await count([{ field: 'name', operator: 'gte', value: 'user 8' }]),
    ).toBe(2)
    expect(
      await count([
        { field: 'email', value: 'user1@test.com', connector: 'OR' },
        { field: 'email', value: 'user3@test.com', connector: 'OR' },
      ]),
    ).toBe(2)
    expect(
      await count([
        { field: 'name', operator: 'gte', value: 'user 3' },
        { field: 'email', value: 'user1@test.com', connector: 'OR' },
        { field: 'email', value: 'user3@test.com', connector: 'OR' },
      ]),
    ).toBe(1)
    expect(
      await count([
        { field: 'name', operator: 'gte', value: 'user 3' },
        { field: 'name', operator: 'lte', value: 'user 5' },
      ]),
    ).toBe(3)
    await expect(
      count([{ field: 'email', operator: 'nope' as 'eq', value: 'x' }]),
    ).rejects.toThrow('operator "nope" is not supported')
  })

  test('updateMany, deleteMany and delete by missing id', async () => {
    const where = [
      { field: 'name', operator: 'starts_with' as const, value: 'user 7' },
    ]
    expect(
      await adapter.updateMany({
        model: 'user',
        where,
        update: { image: 'img' },
      }),
    ).toBe(1)
    expect(await adapter.deleteMany({ model: 'user', where })).toBe(1)
    await adapter.delete({
      model: 'user',
      where: [{ field: 'id', value: 'missing-id' }],
    })
  })
}
