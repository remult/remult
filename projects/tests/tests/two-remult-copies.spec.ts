import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const staticKey = Symbol.for('remult-static1')
const env = 'IGNORE_GLOBAL_REMULT_IN_TESTS'
const originalEnv = process.env[env]
const originalStatic = (globalThis as any)[staticKey]

beforeAll(() => {
  delete process.env[env]
  delete (globalThis as any)[staticKey]
})
afterAll(() => {
  process.env[env] = originalEnv
  ;(globalThis as any)[staticKey] = originalStatic
})

async function loadCopy() {
  vi.resetModules()
  const { Filter } = await import('../../core/index.js')
  const { flags } = await import('../../core/internals.js')
  return { Filter, flags }
}

it('two copies of remult share Filter.skip and the flags', async () => {
  const a = await loadCopy()
  a.flags.ignoreUndefinedInFilter = true
  // as if the first copy is a version without this flag
  delete (a.flags as any).ignoreUndefinedInAndOr
  const b = await loadCopy()

  expect(b.Filter).not.toBe(a.Filter)
  expect(b.Filter.skip === a.Filter.skip).toBe(true)
  expect(b.flags).toBe(a.flags)
  expect(b.flags.ignoreUndefinedInFilter).toBe(true)
  expect(b.flags.ignoreUndefinedInAndOr).toBe(false)
})
