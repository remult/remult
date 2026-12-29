import { describe, expect, it } from 'vitest'
import {
  Entity,
  EntityBase,
  Fields,
  InMemoryDataProvider,
  Relations,
  Remult,
  type Loaded,
} from '../../core'

// ToMany is global to a TS program, so this folder has its own tsconfig.
declare module 'remult' {
  interface ToMany<entityType> {
    getById(id: number): entityType | undefined
  }
}

@Entity('extended-aisles')
class Aisle extends EntityBase {
  @Fields.integer()
  id = 0
  @Relations.toMany<Aisle, Crate>(() => Crate, 'aisleId')
  crates?: Crate[]
}

@Entity('extended-crates')
class Crate extends EntityBase {
  @Fields.integer()
  id = 0
  @Fields.integer()
  aisleId = 0
  @Relations.toOne<Crate, Aisle>(() => Aisle, 'aisleId')
  aisle?: Aisle

  aisleNumber(this: Loaded<Crate, { aisle: true }>) {
    return this.aisle.id
  }
}

describe('ToMany with members added by the app', () => {
  it('a deeper include goes where a shallower one is asked for', async () => {
    const remult = new Remult(new InMemoryDataProvider())
    await remult.repo(Aisle).insert({ id: 7 })
    await remult.repo(Crate).insert({ id: 1, aisleId: 7 })

    const crate = await remult
      .repo(Crate)
      .findIdOrThrow(1, { include: { aisle: { include: { crates: true } } } })

    expect(crate.aisleNumber()).toBe(7)
  })
})
