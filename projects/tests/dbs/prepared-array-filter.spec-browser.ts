import { afterEach, describe } from 'vitest'
import {
  IndexedDbDataProvider,
  JsonDataProvider,
  JsonEntityIndexedDbStorage,
  Remult,
} from '../../core'
import { preparedArrayFilterTests } from './shared-tests/prepared-array-filter'

describe('prepared array filter, IndexedDbDataProvider', () => {
  let db: IndexedDbDataProvider
  afterEach(async () => {
    await db.dropDatabase()
  })
  preparedArrayFilterTests(async () => {
    db = new IndexedDbDataProvider(`remult-paf-${crypto.randomUUID()}`)
    return new Remult(db)
  })
})
describe('prepared array filter, json in indexedDB', () => {
  let storage: JsonEntityIndexedDbStorage
  let dbName: string
  afterEach(async () => {
    storage.db?.close()
    storage.db = undefined
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(dbName)
      req.onsuccess = req.onerror = req.onblocked = () => resolve()
    })
  })
  preparedArrayFilterTests(async () => {
    dbName = `remult-paf-json-${crypto.randomUUID()}`
    storage = new JsonEntityIndexedDbStorage(dbName)
    return new Remult(new JsonDataProvider(storage))
  })
})
