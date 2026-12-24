import { describe, expect, it } from 'vitest'
import {
  Entity,
  Fields,
  InMemoryDataProvider,
  Remult,
  Validators,
} from '../../core'

@Entity('onWriteNotes', { allowApiCrud: true })
class Note {
  @Fields.integer()
  id = 0
  @Fields.string({ validate: Validators.required })
  text = ''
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
})
