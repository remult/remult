// Microbenchmark for loading rows into entities (no database).
// run: npm run bench:load-rows -- [--rows 100000] [--runs 7] [--filter wide]
// (bundled with esbuild and run with plain node: tsx adds per-closure overhead that skews the numbers)
import { Remult } from '../../projects/core/src/context.js'
import type {
  DataProvider,
  EntityDataProvider,
  EntityDataProviderFindOptions,
} from '../../projects/core/src/data-interfaces.js'
import {
  Entity,
  Fields,
  Relations,
  describeClass,
} from '../../projects/core/index.js'
import type { ValueConverter } from '../../projects/core/index.js'

function arg(name: string, def: string) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 ? process.argv[i + 1] : def
}
const ROWS = +arg('rows', '100000')
const RUNS = +arg('runs', '7')
const FILTER = arg('filter', '')

class Status {
  static open = new Status('open')
  static closed = new Status('closed')
  constructor(public code: string) {}
}
const statusConverter: ValueConverter<Status> = {
  toJson: (x) => x?.code,
  fromJson: (x) => (Status as any)[x],
  toDb: (x) => x?.code,
  fromDb: (x) => (Status as any)[x],
}

const wideFields: Record<string, any> = { id: Fields.integer() }
const wideSample: Record<string, (i: number) => any> = { id: (i) => i }
for (let i = 0; i < 30; i++) {
  wideFields['s' + i] = Fields.string()
  wideSample['s' + i] = (r) => 'value ' + i + ' of row ' + r
}
for (let i = 0; i < 15; i++) {
  wideFields['n' + i] = Fields.number()
  wideSample['n' + i] = (r) => r * (i + 1) + 0.5
}
for (let i = 0; i < 8; i++) {
  wideFields['b' + i] = Fields.boolean()
  wideSample['b' + i] = (r) => (r + i) % 2 == 0
}
for (let i = 0; i < 2; i++) {
  wideFields['d' + i] = Fields.date()
  wideSample['d' + i] = (r) => new Date(1700000000000 + r * 60000 + i)
}
wideFields.day = Fields.dateOnly()
wideSample.day = (r) => new Date(2024, r % 12, (r % 28) + 1)
wideFields.json = Fields.json()
wideSample.json = (r) => ({ a: r, tags: ['x', 'y'] })
wideFields.status = Fields.object({ valueConverter: statusConverter })
wideSample.status = (r) => (r % 2 ? Status.open : Status.closed)
wideFields.nullable = Fields.string({ allowNull: true })
wideSample.nullable = () => null

class Wide {
  // field initializers, as real entities have
  s0 = ''
  s1 = ''
  n0 = 0
  b0 = false
}
describeClass(Wide, Entity('wide'), wideFields)

class Narrow {
  id = 0
  name = ''
  amount = 0
  active = false
  createdAt = new Date()
}
describeClass(Narrow, Entity('narrow'), {
  id: Fields.integer(),
  name: Fields.string(),
  amount: Fields.number(),
  active: Fields.boolean(),
  createdAt: Fields.date(),
})
const narrowSample: Record<string, (i: number) => any> = {
  id: (i) => i,
  name: (i) => 'name ' + i,
  amount: (i) => i * 1.5,
  active: (i) => i % 2 == 0,
  createdAt: (i) => new Date(1700000000000 + i * 60000),
}

class Category {
  id = 0
  name = ''
}
describeClass(Category, Entity('category'), {
  id: Fields.integer(),
  name: Fields.string(),
})
class WithRelation {
  id = 0
  name = ''
  categoryId = 0
  category?: Category
}
describeClass(WithRelation, Entity('withRelation'), {
  id: Fields.integer(),
  name: Fields.string(),
  categoryId: Fields.integer(),
  category: Relations.toOne(() => Category, 'categoryId'),
})
const relationSample: Record<string, (i: number) => any> = {
  id: (i) => i,
  name: (i) => 'name ' + i,
  categoryId: (i) => i % 100,
}

function build(sample: Record<string, (i: number) => any>, count: number) {
  const rows: any[] = []
  for (let r = 0; r < count; r++) {
    const row: any = {}
    for (const key in sample) row[key] = sample[key](r)
    rows.push(row)
  }
  return rows
}

const tables = new Map<string, any[]>()
tables.set('wide', build(wideSample, ROWS))
tables.set('narrow', build(narrowSample, ROWS))
tables.set('withRelation', build(relationSample, ROWS))
tables.set(
  'category',
  build({ id: (i) => i, name: (i) => 'category ' + i }, 100),
)
const projected = new Map<string, any[]>()

// Returns prebuilt rows, like a sql provider after its own conversion. Ignores `where`.
const stub: DataProvider = {
  getEntityDataProvider: (entity) =>
    ({
      find: async (options?: EntityDataProviderFindOptions) => {
        const all = tables.get(entity.key)!
        if (!options?.select) return all
        const cacheKey = entity.key + ':' + options.select.join()
        let rows = projected.get(cacheKey)
        if (!rows) {
          rows = all.map((row) => {
            const r: any = {}
            for (const key of options.select!) r[key] = row[key]
            return r
          })
          projected.set(cacheKey, rows)
        }
        return rows
      },
      count: async () => tables.get(entity.key)!.length,
    }) as Partial<EntityDataProvider> as EntityDataProvider,
  transaction: async (what) => what(stub),
}

const remult = new Remult(stub)

const scenarios: { name: string; run: () => Promise<any[]> }[] = [
  { name: 'wide (61 fields), all fields', run: () => remult.repo(Wide).find() },
  {
    name: 'wide (61 fields), select 5',
    run: () =>
      remult.repo(Wide).find({
        select: { id: true, s0: true, n0: true, d0: true, status: true } as any,
      }),
  },
  {
    name: 'narrow (5 fields), all fields',
    run: () => remult.repo(Narrow).find(),
  },
  {
    name: 'narrow (5 fields), select 2',
    run: () => remult.repo(Narrow).find({ select: { id: true, name: true } }),
  },
  {
    name: 'toOne relation, not included',
    run: () => remult.repo(WithRelation).find(),
  },
  {
    name: 'toOne relation, included',
    run: () => remult.repo(WithRelation).find({ include: { category: true } }),
  },
]

async function main() {
  const gc = (globalThis as any).gc as undefined | (() => void)
  console.log(
    `node ${process.version}, ${ROWS} rows, ${RUNS} runs${gc ? '' : ' (no --expose-gc)'}`,
  )
  console.log('ms per 100,000 rows'.padStart(54))
  console.log(
    'scenario'.padEnd(34) + 'median'.padStart(8) + 'min'.padStart(8) + '  runs',
  )
  for (const s of scenarios) {
    if (FILTER && !s.name.includes(FILTER)) continue
    for (let i = 0; i < 2; i++) await s.run()
    const times: number[] = []
    for (let i = 0; i < RUNS; i++) {
      gc?.()
      const start = performance.now()
      const result = await s.run()
      const ms = performance.now() - start
      if (result.length !== ROWS) throw new Error('unexpected row count')
      times.push((ms * 100000) / ROWS)
    }
    const sorted = [...times].sort((a, b) => a - b)
    console.log(
      s.name.padEnd(34) +
        sorted[Math.floor(sorted.length / 2)].toFixed(0).padStart(8) +
        sorted[0].toFixed(0).padStart(8) +
        '  ' +
        times.map((t) => t.toFixed(0)).join(' '),
    )
  }
}
main()
