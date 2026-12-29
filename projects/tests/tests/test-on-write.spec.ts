import { beforeEach, describe, expect, it } from 'vitest'
import {
  BackendMethod,
  Entity,
  Fields,
  InMemoryDataProvider,
  Remult,
  Validators,
  remult,
  repo,
} from '../../core'
import { createRemultServer } from '../../core/server/index.js'

@Entity('onWriteNotes', { allowApiCrud: true })
class Note {
  @Fields.integer()
  id = 0
  @Fields.string({ validate: Validators.required })
  text = ''
}

class NoteWriter {
  static reported: string[] = []
  static reportedInside: string[] = []

  @BackendMethod({ allowed: true })
  static async write(fails: boolean) {
    remult.onWrite((entityKey) => NoteWriter.reported.push(entityKey))
    await repo(Note).insert({ id: 1, text: 'first' })
    NoteWriter.reportedInside = [...NoteWriter.reported]
    if (fails) throw new Error('boom')
  }
}

describe('remult.onWrite', () => {
  const listening = () => {
    const remult = new Remult(new InMemoryDataProvider())
    const written: string[] = []
    const stop = remult.onWrite((entityKey) => written.push(entityKey))
    return { notes: remult.repo(Note), written, stop }
  }

  it('reports an insert, an update and a delete', async () => {
    const { notes, written } = listening()

    const note = await notes.insert({ id: 1, text: 'first' })
    await notes.update(note.id, { text: 'second' })
    await notes.delete(note.id)

    expect(written).toEqual(['onWriteNotes', 'onWriteNotes', 'onWriteNotes'])
  })

  it('reports nothing for a read or a refused save', async () => {
    const { notes, written } = listening()

    await notes.find()
    await notes.insert({ id: 1, text: '' }).catch(() => undefined)

    expect(written).toEqual([])
  })

  it('stops reporting once the listener is removed', async () => {
    const { notes, written, stop } = listening()

    stop()
    await notes.insert({ id: 1, text: 'first' })

    expect(written).toEqual([])
  })

  describe('in a backend method, which runs in one transaction', () => {
    const write = (fails: boolean) =>
      createRemultServer({
        controllers: [NoteWriter],
        entities: [Note],
        dataProvider: new InMemoryDataProvider(),
        logApiEndPoints: false,
      }).handle({
        url: '/api/write',
        method: 'POST',
        body: { args: [fails] },
      } as any)

    beforeEach(() => {
      NoteWriter.reported = []
      NoteWriter.reportedInside = []
    })

    it('reports a write once the transaction commits', async () => {
      await write(false)

      expect(NoteWriter.reportedInside).toEqual([])
      expect(NoteWriter.reported).toEqual(['onWriteNotes'])
    })

    it('reports nothing when the method throws', async () => {
      await write(true)

      expect(NoteWriter.reported).toEqual([])
    })
  })
})
