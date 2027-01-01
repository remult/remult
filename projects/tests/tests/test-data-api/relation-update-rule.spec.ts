import { describe, expect, it } from 'vitest'
import {
  Entity,
  Fields,
  InMemoryDataProvider,
  Relations,
  Remult,
  getEntityRef,
} from '../../../core'
import { TestApiDataProvider } from '../../../core/server'

@Entity('relation_rule_teams', { allowApiCrud: true })
class Team {
  @Fields.integer()
  id = 0
}

@Entity('relation_rule_members', { allowApiCrud: true })
class Member {
  @Fields.integer()
  id = 0

  @Fields.integer({ allowApiUpdate: false })
  lockedId = 0
  @Relations.toOne<Member, Team>(() => Team, { field: 'lockedId' })
  locked?: Team

  @Fields.integer({
    allowApiUpdate: (member) => getEntityRef(member!).isNew(),
  })
  insertOnlyId = 0
  @Relations.toOne<Member, Team>(() => Team, { fields: { id: 'insertOnlyId' } })
  insertOnly?: Team

  @Fields.integer({ includeInApi: false })
  hiddenId = 0
  @Relations.toOne<Member, Team>(() => Team, { field: 'hiddenId' })
  hidden?: Team

  @Fields.integer()
  openId = 0
  @Relations.toOne<Member, Team>(() => Team, { field: 'openId' })
  open?: Team

  @Relations.toOne<Member, Team>(() => Team, {
    findOptions: { where: { id: 1 } },
  })
  found?: Team
}

describe('a to-one relation follows the update rule of its id field', () => {
  const put = async (relation: 'locked' | 'insertOnly' | 'hidden' | 'open') => {
    const dataProvider = new InMemoryDataProvider()
    const backend = new Remult(dataProvider)
    await backend.repo(Team).insert([{ id: 1 }, { id: 2 }])
    await backend.repo(Member).insert({
      id: 1,
      lockedId: 1,
      insertOnlyId: 1,
      hiddenId: 1,
      openId: 1,
    })
    const api = TestApiDataProvider({ dataProvider })
    await api
      .getEntityDataProvider(new Remult(api).repo(Member).metadata)
      .update(1, { [relation]: { id: 2 } })
    return (await backend.repo(Member).findId(1))!
  }

  it('refuses the relation when its id field refuses', async () => {
    expect((await put('locked')).lockedId).toBe(1)
  })

  it('refuses an update when its id field allows only an insert', async () => {
    expect((await put('insertOnly')).insertOnlyId).toBe(1)
  })

  it('refuses the relation when its id field is hidden', async () => {
    expect((await put('hidden')).hiddenId).toBe(1)
  })

  it('allows a relation that has no id field', () => {
    const { found } = new Remult(new InMemoryDataProvider()).repo(Member).fields
    expect(found.apiUpdateAllowed()).toBe(true)
  })

  it('takes the relation when its id field allows it', async () => {
    expect((await put('open')).openId).toBe(2)
  })
})
