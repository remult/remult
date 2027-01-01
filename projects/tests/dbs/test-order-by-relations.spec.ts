import initSqlJs from 'sql.js'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  Entity,
  Fields,
  InMemoryDataProvider,
  Relations,
  Remult,
  SqlDatabase,
  Sort,
} from '../../core'
import type { ClassType } from '../../core'
import { createRemultServer } from '../../core/server'
import { SqlJsDataProvider } from '../../core/remult-sql-js.js'

@Entity('sortVendors', { allowApiCrud: true })
class Vendor {
  @Fields.integer()
  id = 0
  @Fields.string()
  name = ''
  @Fields.string({ includeInApi: false })
  secret = ''
  @Fields.integer({ allowNull: true })
  parentId: number | null = null
  @Relations.toOne<Vendor, Vendor>(() => Vendor, 'parentId')
  parent?: Vendor | null
  @Relations.toMany<Vendor, Rfq>(() => Rfq, 'vendorId')
  rfqs?: Rfq[]
}

// The same table, minus Aspen.
@Entity<HiddenVendor>('sortHiddenVendors', {
  dbName: 'sortVendors',
  allowApiRead: true,
  backendPrefilter: { id: { $ne: 3 } },
  apiPrefilter: { id: { $ne: 3 } },
})
class HiddenVendor {
  @Fields.integer()
  id = 0
  @Fields.string()
  name = ''
}

@Entity('sortRfqs', { allowApiCrud: true })
class Rfq {
  @Fields.integer()
  id = 0
  @Fields.integer({ allowNull: true })
  vendorId: number | null = null
  @Relations.toOne<Rfq, Vendor>(() => Vendor, 'vendorId')
  vendor?: Vendor | null
  @Relations.toOne<Rfq, HiddenVendor>(() => HiddenVendor, 'vendorId')
  hiddenVendor?: HiddenVendor | null
}

@Entity('sortSites', { allowApiCrud: true, id: ['vendorId', 'code'] })
class Site {
  @Fields.integer()
  vendorId = 0
  @Fields.string()
  code = ''
  @Fields.string()
  name = ''
}

@Entity('sortLines', { allowApiCrud: true })
class Line {
  @Fields.integer()
  id = 0
  @Fields.integer()
  rfqId = 0
  @Relations.toOne<Line, Rfq>(() => Rfq, 'rfqId')
  rfq?: Rfq
  @Fields.integer({ allowNull: true })
  siteVendorId: number | null = null
  @Fields.string({ allowNull: true })
  siteCode: string | null = null
  @Relations.toOne<Line, Site>(() => Site, {
    fields: { vendorId: 'siteVendorId', code: 'siteCode' },
  })
  site?: Site | null
  @Fields.string()
  siteRef = ''
  @Relations.toOne<Line, Site>(() => Site, 'siteRef')
  siteByCompoundId?: Site
  @Relations.toOne<Line, Rfq>(() => Rfq, {
    field: 'rfqId',
    findOptions: { where: { id: { $gt: 1 } } },
  })
  filteredRfq?: Rfq
}

const ids = (rows: { id: number }[]) => rows.map((row) => row.id)

describe('orderBy follows relations', () => {
  let remult: Remult

  // SQLite sorts null first in an ascending order. Line 4's Rfq has no Vendor. The Vendor names sort opposite to the ids, and so do the secrets
  // and the Rfq counts. Sites 1/x and 1/y share a vendorId, so only both columns find one row.
  beforeEach(async () => {
    const db = new SqlDatabase(
      new SqlJsDataProvider(initSqlJs().then((x) => new x.Database())),
    )
    remult = new Remult(db)
    await db.ensureSchema(
      [Vendor, Rfq, Site, Line].map(
        (entity) => remult.repo(entity as ClassType<any>).metadata,
      ),
    )
    await remult.repo(Vendor).insert([
      { id: 1, name: 'Cedar', secret: 'a', parentId: null },
      { id: 2, name: 'Birch', secret: 'b', parentId: 1 },
      { id: 3, name: 'Aspen', secret: 'c', parentId: 2 },
    ])
    await remult.repo(Rfq).insert(
      [1, 2, 3, null, 3, 3, 2].map((vendorId, i) => ({
        id: i + 1,
        vendorId,
      })),
    )
    await remult.repo(Site).insert([
      { vendorId: 1, code: 'x', name: 'Zinc' },
      { vendorId: 1, code: 'y', name: 'Alder' },
      { vendorId: 2, code: 'x', name: 'Maple' },
    ])
    await remult.repo(Line).insert([
      { id: 1, rfqId: 1, siteVendorId: 1, siteCode: 'x' },
      { id: 2, rfqId: 2, siteVendorId: 1, siteCode: 'y' },
      { id: 3, rfqId: 3, siteVendorId: 2, siteCode: 'x' },
      { id: 4, rfqId: 4, siteVendorId: null, siteCode: null },
    ])
  })

  const api = () =>
    createRemultServer<any>({
      entities: [Vendor, HiddenVendor, Rfq, Site, Line],
      dataProvider: remult.dataProvider,
      logApiEndPoints: false,
    })
  const getLines = async (sort: string, order?: string) => {
    const response = await api().handle({
      url: '/api/sortLines',
      method: 'GET',
      query: { _sort: sort, ...(order && { _order: order }) },
    } as any)
    return ids(response!.data)
  }

  it('orders by a field two relations away, with a missing related row as null', async () => {
    const lines = remult.repo(Line)

    expect(
      ids(await lines.find({ orderBy: { rfq: { vendor: { name: 'asc' } } } })),
    ).toEqual([4, 3, 2, 1])
    expect(
      ids(await lines.find({ orderBy: { rfq: { vendor: { name: 'desc' } } } })),
    ).toEqual([1, 2, 3, 4])
  })

  it('orders by a self relation', async () => {
    const vendors = await remult
      .repo(Vendor)
      .find({ orderBy: { parent: { name: 'asc' } } })

    expect(ids(vendors)).toEqual([1, 3, 2])
  })

  it('orders by a relation with a two-column foreign key', async () => {
    const lines = await remult
      .repo(Line)
      .find({ orderBy: { site: { name: 'asc' } } })

    expect(ids(lines)).toEqual([4, 2, 3, 1])
  })

  it("orders by a to-many relation's row count", async () => {
    const vendors = await remult
      .repo(Vendor)
      .find({ orderBy: { rfqs: { _count: 'desc' } } })

    expect(ids(vendors)).toEqual([3, 2, 1])
  })

  it('puts nulls first or last whatever the direction', async () => {
    const lines = await remult.repo(Line).find({
      orderBy: { rfq: { vendor: { name: { sort: 'asc', nulls: 'first' } } } },
    })
    const rfqs = await remult.repo(Rfq).find({
      orderBy: { vendorId: { sort: 'desc', nulls: 'last' } },
    })

    expect(ids(lines)).toEqual([4, 3, 2, 1])
    expect(rfqs.map((rfq) => rfq.vendorId)).toEqual([3, 3, 3, 2, 2, 1, null])
  })

  it("orders by the related rows the related entity's backendPrefilter keeps", async () => {
    const lines = await remult.repo(Line).find({
      orderBy: { rfq: { hiddenVendor: { name: 'asc' } } },
    })

    expect(ids(lines)).toEqual([3, 4, 2, 1])
  })

  it('pages through a query without loading the relations', async () => {
    const query = remult.repo(Line).query({
      orderBy: { rfq: { vendor: { name: { sort: 'asc', nulls: 'first' } } } },
      pageSize: 3,
    })
    const seen: number[] = []

    await query.forEach(async (line) => {
      seen.push(line.id)
    })

    expect(seen).toEqual([4, 3, 2, 1])
  })

  it('orders the same over the api', async () => {
    expect(await getLines('rfq.vendor.name', 'asc')).toEqual([4, 3, 2, 1])
    expect(await getLines('rfq.vendor.name', 'asc nulls last')).toEqual([
      3, 2, 1, 4,
    ])
    expect(await getLines('rfq.vendor.name', 'asc nulls first')).toEqual([
      4, 3, 2, 1,
    ])
    const vendors = await api().handle({
      url: '/api/sortVendors',
      method: 'GET',
      query: { _sort: 'rfqs._count', _order: 'desc' },
    } as any)
    expect(ids(vendors!.data)).toEqual([3, 2, 1])
  })

  it("drops an order over the api by what the caller can't read", async () => {
    expect(await getLines('rfq.vendor.secret', 'desc')).toEqual([1, 2, 3, 4])
    expect(await getLines('rfq.hiddenVendor.name', 'asc')).toEqual([1, 2, 3, 4])
  })

  it("refuses a to-many relation's fields", async () => {
    const find = remult
      .repo(Vendor)
      // @ts-expect-error -- rfqs is a to-many
      .find({ orderBy: { rfqs: { id: 'asc' } } })

    await expect(find).rejects.toThrow(
      "orders only by { _count: 'asc' | 'desc' }",
    )
  })

  it('refuses a relation that holds a compound id in one field', async () => {
    const find = remult
      .repo(Line)
      .find({ orderBy: { siteByCompoundId: { name: 'asc' } } })

    await expect(find).rejects.toThrow('compound id')
  })

  it('refuses a relation with findOptions', async () => {
    const find = remult
      .repo(Line)
      .find({ orderBy: { filteredRfq: { id: 'asc' } } })

    await expect(find).rejects.toThrow('findOptions')
  })
})

describe('orderBy follows relations, in providers that cannot', () => {
  const inMemory = () => new Remult(new InMemoryDataProvider())

  it('refuses a related field in memory', async () => {
    const find = inMemory()
      .repo(Line)
      .find({ orderBy: { rfq: { id: 'asc' } } })

    await expect(find).rejects.toThrow(
      "This data provider can't order by a related field",
    )
  })

  it('refuses a to-many count in memory', async () => {
    const find = inMemory()
      .repo(Vendor)
      .find({ orderBy: { rfqs: { _count: 'asc' } } })

    await expect(find).rejects.toThrow(
      "This data provider can't order by a related field",
    )
  })

  it('places nulls first or last in memory', async () => {
    const rfqs = inMemory().repo(Rfq)
    await rfqs.insert(
      [2, null, 1].map((vendorId, i) => ({ id: i + 1, vendorId })),
    )

    const first = await rfqs.find({
      orderBy: { vendorId: { sort: 'asc', nulls: 'first' } },
    })
    const last = await rfqs.find({
      orderBy: { vendorId: { sort: 'desc', nulls: 'last' } },
    })

    expect(first.map((rfq) => rfq.vendorId)).toEqual([null, 1, 2])
    expect(last.map((rfq) => rfq.vendorId)).toEqual([2, 1, null])
  })
})

describe('Sort with a relation path', () => {
  const metadata = new Remult(new InMemoryDataProvider()).repo(Line).metadata

  it('round-trips through an EntityOrderBy and flips nulls when reversed', () => {
    const orderBy = {
      rfq: { vendor: { name: { sort: 'asc', nulls: 'first' } } },
    } as const
    const sort = Sort.translateOrderByToSort(metadata, orderBy as any)

    expect(sort.toEntityOrderBy()).toEqual(orderBy)
    expect(sort.reverse().toEntityOrderBy()).toEqual({
      rfq: { vendor: { name: { sort: 'desc', nulls: 'last' } } },
    })
  })

  it('rejects an order that is neither a direction nor { sort, nulls }', () => {
    expect(() =>
      Sort.translateOrderByToSort(metadata, { id: { sort: 'up' } } as any),
    ).toThrow("expected 'asc', 'desc' or { sort, nulls }")
  })
})
