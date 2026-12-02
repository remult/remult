import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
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
import { JsonFileDataProvider } from '../core/server'

const require = createRequire(import.meta.url)
const REGEX_REMULT_IMPORT = /from 'remult'/

const OPTIONS = {
  secret: 'test-secret-that-is-long-enough-for-better-auth',
  baseURL: 'http://localhost:3000',
  user: { fields: { email: 'email_address' } },
  emailAndPassword: { enabled: true },
} satisfies BetterAuthOptions

const tmpDir = path.resolve('./tmp/better-auth-spec')

async function generateEntities(usePlural: boolean) {
  const adapter = remultAdapter({ authEntities: {}, usePlural })(OPTIONS)
  const { code } = await adapter.createSchema!(OPTIONS, 'unused.ts')
  const file = path.join(tmpDir, `entities${usePlural ? '-plural' : ''}.ts`)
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
      .createSchema!(OPTIONS, 'unused.ts')
    expect(code).toContain(
      '@Relations.toOne<Session, User>(() => User, "userId")',
    )
    expect(code).toContain(
      'export const authEntities = { User, Session, Account, Verification }',
    )
  })
})

describe('better-auth memory', () =>
  suite(false, () => new InMemoryDataProvider()))
describe('better-auth json', () =>
  suite(false, () => new JsonFileDataProvider(path.join(tmpDir, 'json'))))
describe('better-auth node:sqlite', () =>
  suite(false, () => {
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (location: string) => NodeSqliteDatabase
    }
    return new SqlDatabase(
      new NodeSqliteDataProvider(new DatabaseSync(':memory:')),
    )
  }))
describe('better-auth memory usePlural', () =>
  suite(true, () => new InMemoryDataProvider()))

function suite(usePlural: boolean, createDataProvider: () => DataProvider) {
  let adapterFn: ReturnType<typeof remultAdapter>
  let adapter: ReturnType<ReturnType<typeof remultAdapter>>

  beforeAll(async () => {
    const authEntities = await generateEntities(usePlural)
    const dataProvider = createDataProvider()
    adapterFn = remultAdapter({ authEntities, usePlural, dataProvider })
    adapter = adapterFn(OPTIONS)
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

  test('sign up, password reset consumes the token', async () => {
    let resetToken = ''
    const auth = betterAuth({
      ...OPTIONS,
      database: adapterFn,
      emailAndPassword: {
        enabled: true,
        sendResetPassword: async ({ token }) => {
          resetToken = token
        },
      },
    })
    const email = `reset-${crypto.randomUUID()}@test.com`
    await auth.api.signUpEmail({
      body: { email, password: 'old-password', name: 'reset' },
    })
    await auth.api.requestPasswordReset({
      body: { email, redirectTo: '/reset' },
    })
    expect(resetToken).not.toBe('')

    const res = await auth.api.resetPassword({
      body: { token: resetToken, newPassword: 'new-password' },
    })
    expect(res.status).toBe(true)
    await expect(
      auth.api.resetPassword({
        body: { token: resetToken, newPassword: 'other-password' },
      }),
    ).rejects.toThrow()

    const signIn = await auth.api.signInEmail({
      body: { email, password: 'new-password' },
    })
    expect(signIn.user.email).toBe(email)
  })
}
