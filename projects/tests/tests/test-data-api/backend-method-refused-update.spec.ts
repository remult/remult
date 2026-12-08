import { describe, expect, it } from 'vitest'
import {
  BackendMethod,
  Entity,
  Fields,
  InMemoryDataProvider,
  Remult,
  describeClass,
} from '../../../core'
import { createRemultServer } from '../../../core/server/index.js'

class Note {
  id = 0
  editable = false
  text = ''
  async read() {
    return this.text
  }
}
describeClass(
  Note,
  Entity<Note>('refusedUpdateNotes', {
    allowApiCrud: true,
    allowApiUpdate: (note) => note?.editable === true,
  }),
  {
    id: Fields.integer(),
    editable: Fields.boolean(),
    text: Fields.string(),
    read: BackendMethod({ allowed: true }),
  },
)

const read = async (id: number) => {
  const dataProvider = new InMemoryDataProvider()
  await new Remult(dataProvider).repo(Note).insert([
    { id: 1, editable: true, text: 'stored' },
    { id: 2, editable: false, text: 'stored' },
  ])
  const handled = await createRemultServer({
    entities: [Note],
    dataProvider,
    logApiEndPoints: false,
  }).handle({
    url: '/api/refusedUpdateNotes/read',
    method: 'POST',
    body: {
      args: [],
      rowInfo: {
        id,
        data: { text: 'from the client' },
        isNewRow: false,
        wasChanged: true,
      },
    },
  } as any)
  return handled?.data
}

describe('instance backend method on a saved row', () => {
  it('sees the client field when the entity allows the update', async () => {
    expect(await read(1)).toMatchObject({ result: 'from the client' })
  })
  it('sees the stored field when the entity refuses the update', async () => {
    expect(await read(2)).toMatchObject({ result: 'stored' })
  })
})
