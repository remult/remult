import { describe, expect, it } from 'vitest'
import { Entity, Field, Fields, InMemoryDataProvider, Remult } from '../core'

@Entity('undoCategories')
class Category {
  @Fields.integer()
  id = 0
  @Fields.string()
  name = ''
}

@Entity('undoTasks')
class Task {
  @Fields.integer()
  id = 0
  @Fields.string()
  title = ''
  @Field(() => Category)
  first?: Category
  @Field(() => Category)
  second?: Category
  @Field(() => Category)
  third?: Category
}

async function setup() {
  const remult = new Remult(new InMemoryDataProvider())
  const [c1, c2, c3] = await remult.repo(Category).insert([
    { id: 1, name: 'one' },
    { id: 2, name: 'two' },
    { id: 3, name: 'three' },
  ])
  const repo = remult.repo(Task)
  await repo.insert({ id: 1, title: 'a', first: c1, second: c1, third: c1 })
  remult.clearAllCache()
  const task = (await repo.findFirst())!
  return { remult, repo, task, c1, c2, c3 }
}
const settle = () => new Promise((r) => setTimeout(r, 10))

describe('undoChanges with lookup fields', () => {
  it('restores every lookup field before it returns', async () => {
    const { repo, task, c2 } = await setup()
    task.first = c2
    task.second = c2
    task.third = c2
    const ref = repo.getEntityRef(task)
    ref.undoChanges()
    expect(task.first!.id).toBe(1)
    expect(task.second!.id).toBe(1)
    expect(task.third!.id).toBe(1)
    expect(ref.wasChanged()).toBe(false)
  })
  it('keeps a value set right after the undo', async () => {
    const { remult, repo, task, c2, c3 } = await setup()
    task.second = c2
    const ref = repo.getEntityRef(task)
    ref.undoChanges()
    task.second = c3
    task.third = c3
    task.title = 'b'
    await settle()
    expect(task.first!.id).toBe(1)
    expect(task.second!.id).toBe(3)
    expect(task.third!.id).toBe(3)
    expect(task.title).toBe('b')
    await ref.save()
    remult.clearAllCache()
    const saved = (await repo.findFirst())!
    expect(saved.second!.id).toBe(3)
    expect(saved.third!.id).toBe(3)
  })
})
