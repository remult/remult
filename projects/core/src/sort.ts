import type { FieldMetadata } from './column-interfaces.js'
import { remultStatic } from './remult-static.js'
import { getRelationFieldInfo } from './remult3/relationInfoMember.js'
import type {
  EntityMetadata,
  EntityOrderBy,
  RelationOptions,
} from './remult3/remult3.js'

/**
 * The `Sort` class is used to describe sorting criteria for queries. It is mainly used internally,
 * but it provides a few useful functions for working with sorting.
 */
export class Sort {
  /**
   * Translates the current `Sort` instance into an `EntityOrderBy` object.
   *
   * @returns {EntityOrderBy<any>} An `EntityOrderBy` object representing the sort criteria.
   */
  toEntityOrderBy(): EntityOrderBy<any> {
    let result: any = {}
    for (const seg of this.Segments) {
      let target = result
      for (const rel of seg.path ?? []) target = target[rel.key] ??= {}
      target[seg.field.key] = entityOrderByValue(seg)
    }
    return result
  }
  /**
   * Constructs a `Sort` instance with the provided sort segments.
   *
   * @param {...SortSegment[]} segments The sort segments to be included in the sort criteria.
   */
  constructor(...segments: SortSegment[]) {
    this.Segments = segments
  }
  /**
   * The segments of the sort criteria.
   *
   * @type {SortSegment[]}
   */
  Segments: SortSegment[]
  /**
   * Reverses the sort order of the current sort criteria.
   *
   * @returns {Sort} A new `Sort` instance with the reversed sort order.
   */
  reverse() {
    let r = new Sort()
    for (const s of this.Segments) {
      r.Segments.push({
        ...s,
        isDescending: !s.isDescending,
        ...(s.nulls && { nulls: s.nulls === 'first' ? 'last' : 'first' }),
      })
    }
    return r
  }
  /**
   * Compares two objects based on the current sort criteria.
   *
   * @param {any} a The first object to compare.
   * @param {any} b The second object to compare.
   * @param {function(FieldMetadata): string} [getFieldKey] An optional function to get the field key for comparison.
   * @returns {number} A negative value if `a` should come before `b`, a positive value if `a` should come after `b`, or zero if they are equal.
   */
  compare(a: any, b: any, getFieldKey?: (field: FieldMetadata) => string) {
    if (!getFieldKey) getFieldKey = (x) => x.key
    for (let i = 0; i < this.Segments.length; i++) {
      let seg = this.Segments[i]

      let left = sortValue(a, seg, getFieldKey)
      let right = sortValue(b, seg, getFieldKey)
      let descending = seg.isDescending
      let r =
        compareNulls(left, right, seg.nulls) ||
        compareForSort(left, right, descending)
      if (r != 0) {
        return r
      }
    }
    return 0
  }
  /**
   * Translates an `EntityOrderBy` to a `Sort` instance.
   *
   * @template T The entity type for the order by.
   * @param {EntityMetadata<T>} entityDefs The metadata of the entity associated with the order by.
   * @param {EntityOrderBy<T>} [orderBy] The `EntityOrderBy` to be translated.
   * @returns {Sort} A `Sort` instance representing the translated order by.
   */
  static translateOrderByToSort<T>(
    entityDefs: EntityMetadata<T>,
    orderBy: EntityOrderBy<T>,
    path: FieldMetadata[] = [],
    sort = new Sort(),
  ): Sort {
    for (const key in orderBy ?? {}) {
      if (!Object.prototype.hasOwnProperty.call(orderBy, key)) continue
      const element = (orderBy as any)[key]
      const field = entityDefs.fields.find(key)
      if (!field || element === undefined || element === null) continue
      const rel = getRelationFieldInfo(field)
      const segment = (field: FieldMetadata, order: Partial<SortSegment>) => ({
        field,
        ...(path.length && { path }),
        ...order,
      })
      if (rel && typeof element === 'object') {
        if (rel.type === 'toMany')
          sort.Segments.push(
            segment(field, {
              ...countOrder(entityDefs, field, element),
              count: true,
            }),
          )
        else
          Sort.translateOrderByToSort(
            relatedSortTarget(entityDefs, field),
            element,
            [...path, field],
            sort,
          )
        continue
      }
      const order =
        typeof element === 'object'
          ? nullsOrder(entityDefs, field, element)
          : directionOrder(element)
      if (!order) continue
      if (rel?.type === 'toOne') {
        const op = rel.options
        const keys =
          typeof op.field === 'string'
            ? [op.field]
            : Object.values(op.fields ?? {})
        for (const keyInMyEntity of keys)
          sort.Segments.push(
            segment(entityDefs.fields.find(keyInMyEntity!.toString()), order),
          )
      } else sort.Segments.push(segment(field, order))
    }
    return sort
  }
  /**
   * Creates a unique `Sort` instance based on the provided `Sort` and the entity metadata.
   * This ensures that the sort criteria result in a unique ordering of entities.
   *
   * @template T The entity type for the sort.
   * @param {EntityMetadata<T>} entityMetadata The metadata of the entity associated with the sort.
   * @param {Sort} [orderBy] The `Sort` instance to be made unique.
   * @returns {Sort} A `Sort` instance representing the unique sort criteria.
   */
  static createUniqueSort<T>(
    entityMetadata: EntityMetadata<T>,
    orderBy?: Sort,
  ): Sort {
    if (!orderBy) orderBy = new Sort()
    for (const field of entityMetadata.idMetadata.fields) {
      if (!orderBy.Segments.find((x) => x.field == field && !x.path)) {
        orderBy.Segments.push({ field: field })
      }
    }
    return orderBy
  }

  /**
   * Creates a unique `EntityOrderBy` based on the provided `EntityOrderBy` and the entity metadata.
   * This ensures that the order by criteria result in a unique ordering of entities.
   *
   * @template T The entity type for the order by.
   * @param {EntityMetadata<T>} entityMetadata The metadata of the entity associated with the order by.
   * @param {EntityOrderBy<T>} [orderBy] The `EntityOrderBy` to be made unique.
   * @returns {EntityOrderBy<T>} An `EntityOrderBy` representing the unique order by criteria.
   */
  static createUniqueEntityOrderBy<T>(
    entityMetadata: EntityMetadata<T>,
    orderBy?: EntityOrderBy<T>,
  ): EntityOrderBy<T> {
    if (!orderBy || Object.keys(orderBy).length === 0)
      orderBy = entityMetadata.options.defaultOrderBy
    if (!orderBy) orderBy = {} as EntityOrderBy<T>
    else orderBy = { ...orderBy }
    for (const field of entityMetadata.idMetadata.fields) {
      if (!orderBy[field.key as keyof EntityOrderBy<T>]) {
        orderBy[field.key as keyof EntityOrderBy<T>] = 'asc'
      }
    }
    return orderBy
  }
}
export interface SortSegment {
  field: FieldMetadata
  isDescending?: boolean
  /** The to-one relations from the sorted entity to `field`'s entity, when the sort is by a related field. */
  path?: FieldMetadata[]
  /** Where nulls go, whatever the direction. Unset leaves it to the database. */
  nulls?: 'first' | 'last'
  /** `field` is a to-many relation, and the sort is by how many rows it has. */
  count?: boolean
}

const directionOrder = (
  direction: unknown,
): Partial<SortSegment> | undefined =>
  direction === 'desc'
    ? { isDescending: true }
    : direction === 'asc'
      ? {}
      : undefined

// Prisma's `{ sort, nulls }` on a field that isn't a relation.
function nullsOrder(
  entityDefs: EntityMetadata<any>,
  field: FieldMetadata,
  element: any,
): Partial<SortSegment> {
  const { sort, nulls, ...rest } = element
  const order = directionOrder(sort)
  if (
    !order ||
    !['first', 'last', undefined].includes(nulls) ||
    Object.keys(rest).length
  )
    throw new Error(
      `Can't order "${entityDefs.key}" by "${field.key}": expected 'asc', 'desc' or { sort, nulls }`,
    )
  return { ...order, ...(nulls && { nulls }) }
}

// A to-many relation has many values per row, so like Prisma it orders only by how many related rows there are.
function countOrder(
  entityDefs: EntityMetadata<any>,
  field: FieldMetadata,
  element: any,
): Partial<SortSegment> {
  const order = directionOrder(element._count)
  if (!order || Object.keys(element).length !== 1)
    throw new Error(
      `Can't order "${entityDefs.key}" by "${field.key}" fields: a to-many relation orders only by { _count: 'asc' | 'desc' }`,
    )
  refuseRelation(entityDefs, field)
  return order
}

function relatedSortTarget(
  entityDefs: EntityMetadata<any>,
  field: FieldMetadata,
): EntityMetadata<any> {
  const rel = getRelationFieldInfo(field)!
  if (rel.type !== 'toOne' && rel.type !== 'reference')
    throw new Error(
      `Can't order "${entityDefs.key}" by "${field.key}" fields: it isn't a to-one relation`,
    )
  refuseRelation(entityDefs, field)
  return rel.toRepo.metadata as EntityMetadata<any>
}

// A relation's findOptions, or one field holding a compound id, would order by other rows than the relation loads.
function refuseRelation(entityDefs: EntityMetadata<any>, field: FieldMetadata) {
  const rel = getRelationFieldInfo(field)!
  const where = `Can't order "${entityDefs.key}" by "${field.key}" fields: `
  if (rel.options.findOptions)
    throw new Error(where + 'the relation has findOptions')
  if (rel.getFields().compoundIdField)
    throw new Error(where + 'the relation keeps a compound id in one field')
}

function entityOrderByValue(seg: SortSegment) {
  const sort = seg.isDescending ? 'desc' : 'asc'
  return seg.count
    ? { _count: sort }
    : seg.nulls
      ? { sort, nulls: seg.nulls }
      : sort
}

function compareNulls(left: any, right: any, nulls?: 'first' | 'last') {
  if (!nulls || (left == null) === (right == null)) return 0
  return (left == null ? -1 : 1) * (nulls === 'first' ? 1 : -1)
}

// Throws on a relation that wasn't loaded, which would otherwise sort as null.
function sortValue(
  row: any,
  seg: SortSegment,
  getFieldKey: (field: FieldMetadata) => string,
) {
  if (!seg.path && !seg.count) return row[getFieldKey(seg.field)]
  let value = row
  for (const rel of [...(seg.path ?? []), ...(seg.count ? [seg.field] : [])]) {
    value = value[rel.key]
    if (value === null) return null
    if (typeof value !== 'object')
      throw new Error(`Can't sort by "${rel.key}" in memory: it isn't loaded`)
  }
  return seg.count ? value.length : value[seg.field.key]
}
export interface NullOrder {
  asc: 'NULLS FIRST' | 'NULLS LAST'
  desc: 'NULLS FIRST' | 'NULLS LAST'
}

/**
 * Where NULL sorts, for the whole app: set it on both the server and the client.
 * @see https://remult.dev/docs/field-types#where-null-sorts
 */
export const NullSort: { order: NullOrder | 'native' } =
  remultStatic.nullSort || (remultStatic.nullSort = { order: 'native' })

/** Where the database sorts NULL when `ORDER BY` does not say, and how `ORDER BY` puts it elsewhere. */
export interface NativeNullSort {
  /** `unknown`: `ORDER BY` always writes the NULL order. */
  order: NullOrder | 'unknown'
  syntax: 'NULLS FIRST/LAST' | 'CASE WHEN'
}

/** Remult's own order, without a database: `native` is NULL lowest. */
export function isNullFirstSort(isDescending?: boolean): boolean {
  if (NullSort.order === 'native') return !isDescending
  return NullSort.order[isDescending ? 'desc' : 'asc'] === 'NULLS FIRST'
}

export function compareForSort(
  left: any,
  right: any,
  descending: boolean | undefined,
) {
  left = fixValueForSort(left)
  right = fixValueForSort(right)
  // `null > 'a'` and `null < 'a'` are both false, which is not an order.
  if (left == null || right == null) {
    if (left == right) return 0
    return (left == null) === isNullFirstSort(descending) ? -1 : 1
  }
  let r = 0
  if (left > right) r = 1
  else if (left < right) r = -1
  if (descending) r *= -1
  return r
}

export function fixValueForSort(a: any) {
  if (a == undefined || a == null) return a
  if (a.id !== undefined) return a.id
  return a
}
