import { expect, it } from 'vitest'
import {
  Entity,
  Fields,
  InMemoryDataProvider,
  Relations,
  Remult,
  type DataProvider,
} from '../../../core'

@Entity('failingOwners')
class Owner {
  @Fields.integer()
  id = 0
}

@Entity('failingTasks')
class Task {
  @Fields.integer()
  id = 0
  @Fields.integer()
  ownerId = 0
  @Relations.toOne<Task, Owner>(() => Owner, 'ownerId')
  owner?: Owner
}

it('a failing include query rejects the find and nothing else', async () => {
  const memory = new InMemoryDataProvider()
  const db: DataProvider = {
    transaction: (action) => memory.transaction(action),
    getEntityDataProvider: (entity) => {
      const edp = memory.getEntityDataProvider(entity)
      if (entity.key === 'failingOwners')
        edp.find = async () => {
          throw new Error('owners are down')
        }
      return edp
    },
  }
  const remult = new Remult(db)
  await remult.repo(Task).insert({ id: 1, ownerId: 1 })

  const unhandled: unknown[] = []
  const listener = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', listener)
  try {
    await expect(
      remult.repo(Task).find({ include: { owner: true } }),
    ).rejects.toThrow('owners are down')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', listener)
  }
})
