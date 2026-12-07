import { describe, expect, it } from 'vitest'
import { field } from '../query/fixtures.js'
import { isRelationKey, visibleFields } from './columns.js'

const id = field({ key: 'id' })
const name = field({ key: 'name' })
const ownerId = field({ key: 'ownerId' })
const owner = field({
  key: 'owner',
  valFieldKey: 'ownerId',
  relationToOne: {} as any,
})
// a reference field stores its id under its own key: not a separate key column
const ref = field({ key: 'ref', relationToOne: {} as any })
const fields = [id, name, ownerId, owner, ref]
const ids = { id: true as const }
const keys = (fs: { key: string }[]) => fs.map((f) => f.key)

describe('isRelationKey', () => {
  it('a field another relation points at', () => {
    expect(isRelationKey(ownerId, fields)).toBe(true)
    expect(isRelationKey(name, fields)).toBe(false)
    expect(isRelationKey(owner, fields)).toBe(false)
    expect(isRelationKey(ref, fields)).toBe(false)
  })
})

describe('visibleFields', () => {
  it('hides ids and relation keys by default', () => {
    expect(
      keys(
        visibleFields(fields, ids, { hideIds: true, hideRelationKeys: true }),
      ),
    ).toEqual(['name', 'owner', 'ref'])
  })
  it('global rules off shows all', () => {
    expect(
      keys(
        visibleFields(fields, ids, { hideIds: false, hideRelationKeys: false }),
      ),
    ).toEqual(['id', 'name', 'ownerId', 'owner', 'ref'])
  })
  it('per entity override wins both ways', () => {
    expect(
      keys(
        visibleFields(
          fields,
          ids,
          { hideIds: true, hideRelationKeys: true },
          { id: true, name: false },
        ),
      ),
    ).toEqual(['id', 'owner', 'ref'])
  })
})
