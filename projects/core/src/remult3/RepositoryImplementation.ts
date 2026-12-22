import type { ClassType } from '../../classType.js'
import { LookupColumn, makeTitle } from '../column.js'
import { CompoundIdField } from '../CompoundIdField.js'
import type {
  FieldMetadata,
  FieldOptions,
  ValueConverter,
  ValueListItem,
} from '../column-interfaces.js'
import type { AllowedForInstance } from '../context.js'
import { Remult } from '../context.js'
import type { EntityOptions } from '../entity.js'
import { Filter } from '../filter/filter-interfaces.js'
import { Sort, isNullFirstSort } from '../sort.js'
import {
  GroupByCountMember,
  GroupByForApiKey,
  isGroupByOperator,
  type GroupByOptions,
  type GroupByResult,
  type ControllerRef,
  type ControllerRefForControllerBase,
  type EntityFilter,
  type EntityMetadata,
  type EntityOrderBy,
  type EntityRef,
  type EntityRefForEntityBase,
  type FieldRef,
  type FieldsMetadata,
  type FieldsRef,
  type FieldsRefForEntityBase,
  type FindFirstOptions,
  type FindFirstOptionsBase,
  type FindOptions,
  type FindOptionsBase,
  type IdFieldRef,
  type IdMetadata,
  type LifecycleEvent,
  type LiveQuery,
  type LiveQueryChangeInfo,
  type LoadOptions,
  type MembersOnly,
  type NumericKeys,
  type ObjectMembersOnly,
  type RelationOptions,
  type Repository,
  type RepositoryRelations,
  type ValidateFieldEvent,
  type idType,
} from './remult3.js'

import type {
  InsertOrUpdateOptions,
  QueryOptions,
  QueryResult,
  RefSubscriber,
  UpsertOptions,
} from './remult3.js'
import { assign } from '../../assign.js'
import type {
  entityEventListener,
  packedRowInfo,
} from '../__EntityValueProvider.js'
import {
  type DataProvider,
  type EntityDataProvider,
  type EntityDataProviderGroupByOptions,
  type EntityDataProviderFindOptions,
  type ErrorInfo,
  type ProxyEntityDataProvider,
  EntityError,
} from '../data-interfaces.js'
import { ValueConverters } from '../valueConverters.js'

import { findOptionsToJson } from '../data-providers/rest-data-provider.js'
import type {
  SubscriptionListener,
  Unsubscribe,
} from '../live-query/SubscriptionChannel.js'
import type { RemultProxy } from '../remult-proxy.js'
import { remult as defaultRemult } from '../remult-proxy.js'
import {
  entityMember,
  getEntityKey,
  getEntityRef,
  getEntitySettings,
} from './getEntityRef.js'
import { __updateEntityBasedOnWhere } from './__updateEntityBasedOnWhere.js'
import type { columnInfo } from './columnInfo.js'
import {
  type RelationFieldInfo,
  getRelationFieldInfo,
} from './relationInfoMember.js'
import { RelationLoader } from './relation-loader.js'
import {
  type RepositoryInternal,
  getInternalKey,
} from './repository-internals.js'
import { entityDbName } from '../filter/entityDbName.js'
import { fieldDbName } from '../filter/fieldDbName.js'
import { remultStatic } from '../remult-static.js'
import { Validators } from '../validators.js'
import { addValidator } from './addValidator.js'
import { cast, isOfType } from '../isOfType.js'
import { QueryResultImpl } from './QueryResultImpl.js'
import { SubscribableImp } from './SubscribableImp.js'
//import  { remult } from "../remult-proxy";

let classValidatorValidate:
  | ((
      item: any,
      ref: {
        fields: FieldsRef<any>
      },
    ) => Promise<void>)
  | undefined = undefined
// import ("class-validator".toString())
//     .then((v) => {
//         classValidatorValidate = (item, ref) => {
//             return v.validate(item).then(errors => {
//                 for (const err of errors) {
//                     for (const key in err.constraints) {
//                         if (Object.prototype.hasOwnProperty.call(err.constraints, key)) {
//                             const element = err.constraints[key];
//                             ref.fields.find(err.property).error = element;
//                         }
//                     }
//                 }
//             });
//         }
//     })
//     .catch(() => {
//     });

export class RepositoryImplementation<entityType>
  implements Repository<entityType>, RepositoryInternal<entityType>
{
  _notFoundError(id: any) {
    return {
      message: `id ${id} not found in entity ${this.metadata.key}`,
      httpStatusCode: 404,
    } satisfies ErrorInfo<any>
  }
  _noMatchError() {
    return {
      message: `no row matches the filter in entity ${this.metadata.key}`,
      httpStatusCode: 404,
    } satisfies ErrorInfo<any>
  }
  [getInternalKey]() {
    return this
  }
  async _createAfterFilter(
    orderBy: EntityOrderBy<entityType>,
    lastRow: entityType,
  ): Promise<EntityFilter<entityType>> {
    const ref = this.getEntityRef(lastRow)
    const filter: EntityFilter<entityType> = { $or: [] }
    const or = filter.$or!
    let equal: EntityFilter<entityType> = {}
    for (const { field, isDescending } of Sort.translateOrderByToSort(
      this.metadata,
      orderBy,
    ).Segments) {
      // A string key cannot name an entity member for TypeScript.
      const keyIs = (condition: unknown) =>
        ({ [field.key]: condition }) as EntityFilter<entityType>
      // An unloaded relation reads `undefined`, its id is there.
      const value =
        (
          ref.fields.find(field.key) as IdFieldRef<entityType, unknown>
        ).getId() ?? null
      const nullFirst = isNullFirstSort(isDescending)
      if (value === null) {
        if (nullFirst) or.push({ ...equal, $not: keyIs(null) })
      } else {
        or.push({
          ...equal,
          ...keyIs(isDescending ? { $lt: value } : { $gt: value }),
        })
        if (field.allowNull && !nullFirst) or.push({ ...equal, ...keyIs(null) })
      }
      equal = { ...equal, ...keyIs(value) }
    }
    return filter
  }

  relations(item: entityType) {
    return new Proxy<RepositoryRelations<entityType>>({} as any, {
      get: (target: any, key: string) => {
        const field = this.fields.find(key)

        const rel = getRelationFieldInfo(field)
        if (!rel) throw Error(key + ' is not a relation')
        const { toRepo, returnNull, returnUndefined } =
          this._getFocusedRelationRepo(field, item)

        if (rel.type === 'toMany') return toRepo
        else
          return {
            findOne: (options?: FindOptionsBase<any>) => {
              if (returnNull) return Promise.resolve(null)
              if (returnUndefined) return Promise.resolve(undefined)
              return toRepo.findFirst({}, options)
            },
          }
      },
    })
  }
  _getFocusedRelationRepo(field: FieldMetadata, item: entityType) {
    const rel = getRelationFieldInfo(field)!
    let repo = rel.toRepo as RepositoryImplementation<any>

    let { findOptions, returnNull, returnUndefined } =
      this._findOptionsBasedOnRelation(rel, field, undefined, item, repo)
    const toRepo = new RepositoryImplementation(
      repo._entity,
      repo._remult,
      repo._dataProvider,
      repo._info,
      findOptions,
    )
    return { toRepo, returnNull, returnUndefined }
  }

  private __edp?: EntityDataProvider
  get _edp() {
    return this.__edp
      ? this.__edp
      : (this.__edp = this._dataProvider.getEntityDataProvider(this.metadata))
  }
  constructor(
    private _entity: ClassType<entityType>,
    public _remult: Remult,
    public _dataProvider: DataProvider,
    private _info: EntityFullInfo<entityType>,
    private _defaultFindOptions?: FindOptions<entityType>,
  ) {}
  async aggregate<
    sumFields extends NumericKeys<entityType>[] | undefined = undefined,
    averageFields extends NumericKeys<entityType>[] | undefined = undefined,
    minFields extends (keyof MembersOnly<entityType>)[] | undefined = undefined,
    maxFields extends (keyof MembersOnly<entityType>)[] | undefined = undefined,
    distinctCountFields extends
      | (keyof MembersOnly<entityType>)[]
      | undefined = undefined,
  >(
    options: Omit<
      GroupByOptions<
        entityType,
        never,
        sumFields extends undefined ? never : sumFields,
        averageFields extends undefined ? never : averageFields,
        minFields extends undefined ? never : minFields,
        maxFields extends undefined ? never : maxFields,
        distinctCountFields extends undefined ? never : distinctCountFields
      >,
      'limit' | 'page' | 'orderBy'
    >,
  ): Promise<
    GroupByResult<
      entityType,
      never,
      sumFields extends undefined ? never : sumFields,
      averageFields extends undefined ? never : averageFields,
      minFields extends undefined ? never : minFields,
      maxFields extends undefined ? never : maxFields,
      distinctCountFields extends undefined ? never : distinctCountFields
    >
  > {
    return (await this.groupBy(options))[0]
  }
  async groupBy<
    groupByFields extends
      | (keyof MembersOnly<entityType>)[]
      | undefined = undefined,
    sumFields extends NumericKeys<entityType>[] | undefined = undefined,
    averageFields extends NumericKeys<entityType>[] | undefined = undefined,
    minFields extends (keyof MembersOnly<entityType>)[] | undefined = undefined,
    maxFields extends (keyof MembersOnly<entityType>)[] | undefined = undefined,
    distinctCountFields extends
      | (keyof MembersOnly<entityType>)[]
      | undefined = undefined,
  >(
    options: GroupByOptions<
      entityType,
      groupByFields extends undefined ? never : groupByFields,
      sumFields extends undefined ? never : sumFields,
      averageFields extends undefined ? never : averageFields,
      minFields extends undefined ? never : minFields,
      maxFields extends undefined ? never : maxFields,
      distinctCountFields extends undefined ? never : distinctCountFields
    >,
  ): Promise<
    GroupByResult<
      entityType,
      groupByFields extends undefined ? never : groupByFields,
      sumFields extends undefined ? never : sumFields,
      averageFields extends undefined ? never : averageFields,
      minFields extends undefined ? never : minFields,
      maxFields extends undefined ? never : maxFields,
      distinctCountFields extends undefined ? never : distinctCountFields
    >[]
  > {
    var dpOptions = await this.__buildGroupByOptions(options)
    const result = await this._edp.groupBy(dpOptions)

    //@ts-ignore
    if (!options?.[GroupByForApiKey] && options.group) {
      const loaderOptions: LoadOptions<entityType> = {
        include: {},
      }
      for (const key of options.group) {
        loaderOptions!.include![key] = true
      }
      const loader = new RelationLoader()
      await this._populateRelationsForFields(
        dpOptions.group!,
        loaderOptions,
        result,
        loader,
      )
      await loader.resolveAll()
    }
    return result as any
  }
  async __buildGroupByOptions(
    options: GroupByOptions<entityType, any, any, any, any, any, any>,
  ) {
    let findOptions = await this._buildEntityDataProviderFindOptions({
      ...options,
    })

    const getField = (key: keyof entityType) => {
      const r = this.metadata.fields.find(key as string)
      if (r === undefined)
        throw Error(`key "${key as string}" not found in entity`)
      return r
    }
    const getFieldNotInGroupBy = (key: keyof entityType) => {
      if (options?.group?.includes(key as any))
        throw Error(
          `field "${
            key as string
          }" cannot be used both in an aggregate and in group by`,
        )
      return getField(key)
    }

    var dpOptions: EntityDataProviderGroupByOptions = {
      where: findOptions.where,
      limit: findOptions.limit,
      page: findOptions.page,
      group: options?.group?.map(getField),
      sum: options?.sum?.map(getFieldNotInGroupBy),
      avg: options?.avg?.map(getFieldNotInGroupBy),
      min: options?.min?.map(getFieldNotInGroupBy),
      max: options?.max?.map(getFieldNotInGroupBy),
      distinctCount: options?.distinctCount?.map(getFieldNotInGroupBy),
    }
    if (options?.orderBy) {
      dpOptions.orderBy = []
      for (const key in options.orderBy) {
        if (Object.prototype.hasOwnProperty.call(options?.orderBy, key)) {
          const element = (options.orderBy as any)[key]
          if (element)
            if (typeof element === 'string') {
              // ordering by a raw column is only valid for grouped fields -
              // skip others so behavior is consistent across data providers
              if (key !== GroupByCountMember && !options?.group?.includes(key))
                continue
              dpOptions.orderBy.push({
                field:
                  key === GroupByCountMember ? undefined : getField(key as any),
                isDescending: element === 'desc',
                operation: key === GroupByCountMember ? 'count' : undefined,
              })
            } else {
              for (const operation in element) {
                if (Object.prototype.hasOwnProperty.call(element, operation)) {
                  if (!isGroupByOperator(operation))
                    throw new Error('Invalid aggregate sort operation')
                  const direction = element[operation]
                  dpOptions.orderBy.push({
                    field: this.metadata.fields.find(key as string),
                    isDescending: direction === 'desc',
                    operation,
                  })
                }
              }
            }
        }
      }
    }
    return dpOptions
  }
  _idCache = new Map<any, any>()
  _getCachedById(
    id: any,
    doNotLoadIfNotFound: boolean,
  ): entityType | undefined {
    id = id + ''
    this._getCachedByIdAsync(id, doNotLoadIfNotFound)
    let r = this._idCache.get(id)
    if (r instanceof Promise) return undefined
    return r
  }
  async _getCachedByIdAsync(
    id: any,
    doNotLoadIfNotFound: boolean,
  ): Promise<entityType | undefined> {
    id = id + ''
    let r = this._idCache.get(id)
    if (r instanceof Promise) return await r
    if (this._idCache.has(id)) {
      return r
    }
    if (doNotLoadIfNotFound) return undefined
    this._idCache.set(id, undefined)
    let row = this.findId(id).then((row) => {
      if (row === undefined) {
        r = null
      } else r = row
      this._idCache.set(id, r)
      return r
    })
    this._idCache.set(id, row)
    return await row
  }
  _addToCache(item: entityType) {
    if (item) this._idCache.set(this.getEntityRef(item).getId() + '', item)
  }

  get metadata(): EntityMetadata<entityType> {
    return this._info
  }

  listeners?: entityEventListener<entityType>[]
  addEventListener(listener: entityEventListener<entityType>) {
    if (!this.listeners) this.listeners = []
    this.listeners.push(listener)
    return () => {
      this.listeners!.splice(this.listeners!.indexOf(listener), 1)
    }
  }

  query<
    Options extends QueryOptions<entityType> & {
      aggregate?: Omit<
        GroupByOptions<
          entityType,
          never,
          NumericKeys<entityType>[],
          NumericKeys<entityType>[],
          (keyof MembersOnly<entityType>)[],
          (keyof MembersOnly<entityType>)[],
          (keyof MembersOnly<entityType>)[]
        >,
        'group' | 'orderBy' | 'where' | 'limit' | 'page'
      >
    },
  >(options?: Options): any {
    return new QueryResultImpl(options!, this) as any
  }

  getEntityRef(entity: entityType): EntityRef<entityType> {
    let x = entity[
      entityMember as keyof entityType
    ] as rowHelperImplementation<entityType>
    if (!x) {
      this._fixTypes(entity)
      x = new rowHelperImplementation(
        this._info,
        entity,
        this,
        this._edp,
        this._remult,
        true,
      )
      Object.defineProperty(entity, entityMember, {
        //I've used define property to hide this member from console.lo g
        get: () => x,
      })
      x.saveOriginalData()
    }
    return x
  }
  async delete(id: idType<entityType>): Promise<void>
  async delete(item: Partial<MembersOnly<entityType>>): Promise<void>
  async delete(
    item: Partial<MembersOnly<entityType>> | idType<entityType>,
  ): Promise<void> {
    const ref = getEntityRef(item, false)
    if (ref) return ref.delete()

    if (typeof item === 'string' || typeof item === 'number')
      if (this._dataProvider.isProxy) return this._edp.delete([item])
      else {
        let ref2 = await this.findId(item)
        if (!ref2) throw this._notFoundError(item)
        return await getEntityRef(ref2).delete()
      }

    let ref2 = this._getRefForExistingRow(item as entityType, undefined)
    if (!this._dataProvider.isProxy) await ref2.reload()
    return ref2.delete()
  }
  __cleanupPartialObject(item: Partial<MembersOnly<entityType>>) {
    const keys = Object.keys(item)
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index] as keyof MembersOnly<entityType>
      const field = this.fields[key]
      if (field) {
        const rel = getRelationFieldInfo(field)
        if (rel && rel.type === 'toOne' && rel.options.field) {
          let fieldIndex = keys.indexOf(rel.options.field)
          if (fieldIndex > index) {
            let relId = rel.toRepo.getEntityRef(item[key]).getId()
            if (relId !== item[rel.options.field]) {
              delete item[key as keyof Partial<MembersOnly<entityType>>]
            }
          }
        }
      }
    }

    for (const key in item) {
      if (Object.prototype.hasOwnProperty.call(item, key)) {
        const element = item[key]
        const rel = getRelationFieldInfo(this.fields[key])
      }
    }
    for (const field of this.fields) {
    }
  }

  insert(
    item: Partial<MembersOnly<entityType>>[],
    options?: InsertOrUpdateOptions,
  ): Promise<entityType[]>
  insert(
    item: Partial<MembersOnly<entityType>>,
    options?: InsertOrUpdateOptions,
  ): Promise<entityType>
  async insert(
    entity:
      | Partial<MembersOnly<entityType>>
      | Partial<MembersOnly<entityType>>[],
    options?: InsertOrUpdateOptions,
  ): Promise<entityType | entityType[]> {
    if (Array.isArray(entity)) {
      const useBulk =
        this._dataProvider.isProxy || this.metadata.options.bulkInsert
      if (!useBulk) {
        const r = []
        for (const item of entity) r.push(await this.insert(item, options))
        if (options?.select === 'none') return undefined!
        return r
      }
      const slots: {
        ref: rowHelperImplementation<entityType>
        skip: boolean
        row?: any
      }[] = []
      const raw: any[] = []
      for (const item of entity) {
        this.__cleanupPartialObject(item)
        let ref = getEntityRef(
          item,
          false,
        ) as unknown as rowHelperImplementation<entityType>
        if (ref) {
          if (!ref.isNew()) throw 'Item is not new'
        } else {
          ref = this.getEntityRef(
            this.create(item),
          ) as rowHelperImplementation<entityType>
        }
        const dto = await ref.buildDtoForInsert()
        if (dto === null) {
          slots.push({ ref, skip: true })
        } else {
          slots.push({ ref, skip: false })
          raw.push(dto)
        }
      }
      if (raw.length) {
        const inserted = await this._edp.insert(raw, options)
        let i = 0
        for (const slot of slots) {
          if (!slot.skip) slot.row = inserted[i++]
        }
      }
      const result = await promiseAll(slots, (slot) =>
        slot.ref.processInsertResponseDto(slot.row),
      )
      if (options?.select === 'none') return undefined!
      return result
    } else {
      let ref = getEntityRef(entity, false) as unknown as EntityRef<entityType>
      let result = undefined
      if (ref) {
        if (!ref.isNew()) throw 'Item is not new'
        result = await ref.save(options)
      } else {
        this.__cleanupPartialObject(entity)
        result = await this.getEntityRef(this.create(entity)).save(options)
      }
      if (options?.select === 'none') return undefined!
      return result
    }
  }
  get fields() {
    return this.metadata.fields
  }
  async validate(
    entity: Partial<MembersOnly<entityType>>,
    ...fields: (keyof MembersOnly<entityType>)[]
  ): Promise<ErrorInfo<entityType> | undefined> {
    {
      let ref: rowHelperImplementation<any> = getEntityRef(entity, false) as any
      if (!ref) ref = this.getEntityRef({ ...entity } as any) as any

      if (!fields || fields.length === 0) {
        return await ref.validate()
      } else {
        ref.__clearErrorsAndReportChanged()
        let hasError = false
        for (const f of fields) {
          if (!(await ref.fields.find(f as string).validate())) hasError = true
        }
        if (!hasError) return undefined
        return ref.buildErrorInfoObject()
      }
    }
  }
  private __createDto(basedOn: Partial<MembersOnly<entityType>>) {
    this.__cleanupPartialObject(basedOn)
    const ref = this.getEntityRef({
      ...basedOn,
    } as any) as rowHelperImplementation<entityType>
    const r = ref.copyDataToObject(false)
    const keys = Object.keys(basedOn)
    for (const element of this.fields) {
      if (element.dbReadOnly || !keys.includes(element.key))
        delete r[element.key]
    }
    return r
  }

  async updateMany({
    where,
    set,
  }: {
    where: EntityFilter<entityType>
    set: Partial<MembersOnly<entityType>>
  }): Promise<number> {
    this.__cleanupPartialObject(set)
    Filter.throwErrorIfFilterIsEmpty(where, 'updateMany')
    if (this._dataProvider.isProxy) {
      return (this._edp as any as ProxyEntityDataProvider).updateMany(
        where === 'all' ? 'all' : await this._translateWhereToFilter(where),
        this.__createDto({ ...set }),
      )
    } else {
      let updated = 0
      if (where === 'all') where = undefined!
      for await (const item of this.query({ where, aggregate: undefined! })) {
        assign(item, set)
        await getEntityRef(item).save({ select: 'none' })
        updated++
      }
      return updated
    }
  }
  update(
    id: idType<entityType>,
    item: Partial<MembersOnly<entityType>>,
    options?: InsertOrUpdateOptions,
  ): Promise<entityType>
  update(
    originalItem: Partial<MembersOnly<entityType>>,
    item: Partial<MembersOnly<entityType>>,
    options?: InsertOrUpdateOptions,
  ): Promise<entityType>
  async update(
    id: any,
    entity: Partial<MembersOnly<entityType>>,
    options?: InsertOrUpdateOptions,
  ): Promise<entityType> {
    function returnResult(result: entityType) {
      if (options?.select === 'none') return undefined!
      return result
    }
    {
      let ref = getEntityRef(entity, false)
      if (ref)
        return returnResult((await ref.save(options)) as unknown as entityType)
    }
    if (id === undefined || id === null) throw this._notFoundError(id)
    {
      let ref = getEntityRef(id, false)
      if (ref) {
        assign(id, entity)
        return returnResult(await ref.save(options))
      }
    }
    this.__cleanupPartialObject(entity)
    let ref: rowHelperImplementation<entityType>
    if (typeof id === 'object') {
      ref = this._getRefForExistingRow(
        id,
        this.metadata.idMetadata.getId(id),
      ) as unknown as typeof ref
      Object.assign(ref.instance as any, entity)
    } else
      ref = this._getRefForExistingRow(
        entity,
        id,
      ) as unknown as rowHelperImplementation<entityType>
    if (this._dataProvider.isProxy) {
      return returnResult(await ref.save(options, Object.keys(entity)))
    } else {
      const r = await ref.reload()
      if (!r) throw this._notFoundError(ref.id)
      for (const key in entity) {
        if (Object.prototype.hasOwnProperty.call(entity, key)) {
          let f = ref.fields[key]
          if (entity[key] === undefined && getRelationFieldInfo(f.metadata))
            continue
          //@ts-ignore
          if (f) r[key] = entity[key]
        }
      }
      await this._fixTypes(r)
      return returnResult(await ref.save(options))
    }
  }

  upsert(options: UpsertOptions<entityType>[]): Promise<entityType[]>
  upsert(options: UpsertOptions<entityType>): Promise<entityType>
  async upsert(
    options: UpsertOptions<entityType> | UpsertOptions<entityType>[],
  ): Promise<any> {
    if (this._dataProvider.isProxy) {
      let rawRows = await (
        this._edp as any as ProxyEntityDataProvider
      ).upsertMany(
        (Array.isArray(options) ? options : [options]).map((x) => {
          if (this._defaultFindOptions?.where) {
            __updateEntityBasedOnWhere<entityType>(
              this.metadata,
              this._defaultFindOptions.where,
              x.where as entityType,
            )
            this._fixTypes(x)
          }
          return {
            where: this.__createDto(x.where),
            set: x.set ? this.__createDto(x.set) : undefined,
          }
        }),
      )
      const loader = new RelationLoader()
      const result = await this._loadManyToOneForManyRows(rawRows, {}, loader)
      await loader.resolveAll()
      if (Array.isArray(options)) return result
      else return result[0]
    }

    if (Array.isArray(options)) {
      return promiseAll(options, (x) => this.upsert(x))
    }
    let op = options as UpsertOptions<entityType>
    var row = await this.findFirst(op.where as any, { createIfNotFound: true })
    var ref = getEntityRef(row, false)
    if (ref.isNew()) {
      if (op.set) {
        assign(row, op.set)
      }
      return await ref.save()
    } else {
      if (op.set) {
        assign(row, op.set)
        return await ref.save()
      }
      return row
    }
  }

  private _getRefForExistingRow(
    entity: Partial<MembersOnly<entityType>>,
    id: string | number | undefined,
  ) {
    let ref = getEntityRef(entity, false)
    if (!ref) {
      const instance = new this._entity(this._remult)

      for (const field of this._fieldsOf(entity)) {
        const key = field.key as keyof Partial<MembersOnly<entityType>>
        instance[key] = entity[key] as any
      }
      this._fixTypes(instance)
      let row = new rowHelperImplementation(
        this._info,
        instance,
        this,
        this._edp,
        this._remult,
        false,
      )
      if (typeof id === 'object') id = this.metadata.idMetadata.getId(id)
      if (id) {
        row.id = id
        row.originalId = id
      } else row.id = row.getId()
      ref = row as any
      Object.defineProperty(instance, entityMember, {
        get: () => row,
      })
    }
    return ref
  }

  save(
    item: Partial<MembersOnly<entityType>>[],
    options?: InsertOrUpdateOptions,
  ): Promise<entityType[]>
  save(
    item: Partial<MembersOnly<entityType>>,
    options?: InsertOrUpdateOptions,
  ): Promise<entityType>
  async save(
    entity:
      | Partial<MembersOnly<entityType>>
      | Partial<MembersOnly<entityType>>[],
    options?: InsertOrUpdateOptions,
  ): Promise<entityType | entityType[]> {
    if (Array.isArray(entity)) {
      return promiseAll(entity, (x) => this.save(x))
    } else {
      let ref = getEntityRef(entity, false) as unknown as EntityRef<entityType>
      if (ref) return await ref.save(options)
      else if (entity instanceof EntityBase) {
        return await this.getEntityRef(entity as unknown as entityType).save(
          options,
        )
      } else {
        let id = this.metadata.idMetadata.getId(entity)
        if (id === undefined) return this.insert(entity, options)
        return this.update(id, entity, options)
      }
    }
  }
  liveQuery(options?: FindOptions<entityType>) {
    if (!options) options = {}
    return {
      subscribe: (l) => {
        let listener = l as SubscriptionListener<
          LiveQueryChangeInfo<entityType>
        >
        if (typeof l === 'function') {
          listener = {
            next: l,
            complete: () => {},
            error: () => {},
          }
        }

        listener.error ??= () => {}
        listener.complete ??= () => {}
        return this._remult.liveQuerySubscriber.subscribe<entityType>( //TODO - figure out why the type was required
          this,
          options!,
          listener,
        )
      },
    } as LiveQuery<entityType>
  }

  async _rawFind(
    options: FindOptions<entityType> | undefined,
    skipOrderByAndLimit = false,
    loader: RelationLoader,
    actualFind: (ops: EntityDataProviderFindOptions) => Promise<any[]>,
  ) {
    if (!options) options = {}

    if (this._defaultFindOptions) {
      options = { ...this._defaultFindOptions, ...options }
    }
    let findOptions = options
    if (
      (!findOptions.orderBy || Object.keys(findOptions.orderBy).length === 0) &&
      !this._dataProvider.isProxy &&
      this._info.entityInfo.defaultOrderBy
    ) {
      findOptions = {
        ...findOptions,
        orderBy: this._info.entityInfo.defaultOrderBy,
      }
    }
    let opt = await this._buildEntityDataProviderFindOptions(findOptions)
    if (skipOrderByAndLimit) {
      delete opt.orderBy
      delete opt.limit
    }

    Remult.onFind(this._info, options)
    const rawRows = await actualFind(opt)
    let result = await this._loadManyToOneForManyRows(rawRows, options, loader)
    return result
  }

  async find(options?: FindOptions<entityType>): Promise<entityType[]>
  async find(
    options?: FindOptions<entityType>,
    skipOrderByAndLimit?: boolean,
  ): Promise<entityType[]>
  async find(
    options?: FindOptions<entityType>,
    skipOrderByAndLimit = false,
  ): Promise<entityType[]> {
    const loader = new RelationLoader()
    const result = await this._rawFind(
      options,
      skipOrderByAndLimit,
      loader,
      (x) => this._edp.find(x),
    )
    await loader.resolveAll()
    return result
  }

  async _buildEntityDataProviderFindOptions(options: FindOptions<entityType>) {
    options = { ...options }
    let opt: EntityDataProviderFindOptions = {}

    opt = {}
    if (options.args) opt.args = options.args
    if (options.select) {
      opt.select = Object.keys(options.select)
        .filter((x) => (options.select as any)[x as any])
        .map((x) => {
          let f = this.metadata.fields.find(x)
          const r = getRelationFieldInfo(f)
          if (r) {
            throw new Error(
              `select is not allowed for relation field ${x} in entity ${this.metadata.label}, use include instead`,
            )
          }
          if (!f)
            throw new Error(
              `Field ${x} not found in entity ${this.metadata.label}`,
            )
          return f.key
        })
    }
    opt.where = await this._translateWhereToFilter(options.where)
    if (options.orderBy !== undefined)
      opt.orderBy = Sort.translateOrderByToSort(this.metadata, options.orderBy)
    if (options.limit !== undefined) opt.limit = options.limit
    if (options.page !== undefined) opt.page = options.page
    return opt
  }
  async _fromJsonArray(jsonItems: any[], loadOptions: LoadOptions<entityType>) {
    const loader = new RelationLoader()
    const result = await this._loadManyToOneForManyRows(
      jsonItems.map((row) => {
        let result: any = {}
        for (const col of this.metadata.fields.toArray()) {
          result[col.key] = col.valueConverter.fromJson(row[col.key])
        }
        return result
      }),
      loadOptions,
      loader,
    )
    await loader.resolveAll()
    return result
  }
  private async _loadManyToOneForManyRows(
    rawRows: any[],
    loadOptions: LoadOptions<entityType> &
      Pick<FindOptionsBase<entityType>, 'select'>,
    loader: RelationLoader,
  ): Promise<entityType[]> {
    let loadFields: FieldMetadata[] | undefined = undefined
    if (loadOptions?.load) loadFields = loadOptions.load(this.metadata.fields)

    for (const col of this.metadata.fields) {
      let ei = getEntitySettings(col.valueType, false)

      if (ei) {
        let isRelation = getRelationFieldInfo(col)
        if (!isRelation) {
          let load = !col.options.lazy
          if (loadFields !== undefined) load = loadFields.includes(col)
          if (load) {
            let repo = this._remult.repo(
              col.valueType,
            ) as RepositoryImplementation<any>
            let toLoad: any[] = []
            for (const r of rawRows) {
              let val = r[col.key]
              if (
                val !== undefined &&
                val !== null &&
                !toLoad.includes(val) &&
                !repo._idCache.has(val + '')
              ) {
                toLoad.push(val)
              }
            }
            if (toLoad.length > 0) {
              await loadManyToOne(repo, toLoad)
            }
          }
        }
      }
    }
    async function loadManyToOne(
      repo: RepositoryImplementation<any>,
      toLoad: any[],
    ) {
      let rows = await repo.find(
        { where: repo.metadata.idMetadata.getIdFilter(...toLoad) },
        true,
      )
      for (const r of rows) {
        repo._addToCache(r)
      }
    }
    const excludeRelationMembers = new Set<string>(
      this.fields
        .toArray()
        .map((f) => {
          const i = this.__getRelationAndInclude(f, loadOptions)
          if (i.rel && !i.incl) return f.key
          return undefined
        })
        .filter((x) => x !== undefined),
    )
    const select = loadOptions?.select
    let fieldsExcludedBySelect: Set<string> | undefined = undefined
    let partialLoad: PartialLoad | undefined = undefined
    if (select) {
      const selected = new Set(
        Object.keys(select).filter((x) => (select as any)[x]),
      )
      fieldsExcludedBySelect = new Set(
        this.fields
          .toArray()
          .map((f) => f.key)
          .filter((key) => !selected.has(key)),
      )
      partialLoad = buildPartialLoad(
        this._entity.prototype,
        this.metadata.fields.toArray(),
        selected,
      )
    }
    const snapshotPlans: SnapshotPlans = {
      prototype: this._entity.prototype,
      allFields: this.metadata.fields.toArray(),
    }
    let result = await promiseAll(rawRows, (r) =>
      this._mapRawDataToResult(
        r,
        loadFields,
        excludeRelationMembers,
        fieldsExcludedBySelect,
        partialLoad,
        snapshotPlans,
      ),
    )
    const fields = this.metadata.fields.toArray()
    this._populateRelationsForFields(fields, loadOptions, result, loader)
    return result
  }
  private _populateRelationsForFields(
    fields: FieldMetadata<unknown, unknown>[],
    loadOptions: LoadOptions<entityType>,
    result: entityType[],
    loader: RelationLoader,
  ) {
    for (const col of fields) {
      let { rel, incl } = this.__getRelationAndInclude(col, loadOptions)

      if (rel)
        if (incl) {
          const otherRepo = rel.toRepo
          for (const row of result) {
            let { findOptions, returnNull, returnUndefined } =
              this._findOptionsBasedOnRelation(rel, col, incl, row, otherRepo)
            const colKey = col.key as keyof entityType
            if (returnNull) row[colKey] = null!
            else if (returnUndefined) row[colKey] = undefined!
            else {
              const entityType = rel.toEntity
              const toRepo = otherRepo as RepositoryImplementation<any>
              loader
                .load(
                  {
                    entityType,
                    find: (options) =>
                      toRepo._rawFind(options, false, loader, (o) =>
                        toRepo._edp.find(o),
                      ),
                    metadata: toRepo.metadata,
                  },
                  findOptions,
                )
                .then((result) => {
                  if (result.length == 0 && rel!.type == 'toOne') return
                  row[colKey] =
                    rel!.type !== 'toMany'
                      ? result.length == 0
                        ? null
                        : result[0]
                      : result
                })
                // The find fails through the loader's own promise: a second, unhandled rejection would stop a Node process.
                .catch(() => {})
            }
          }
        } else {
          for (const row of result) {
            // Deleting the relation's accessor would drop its change tracking, so only a plain value goes.
            if (!Object.getOwnPropertyDescriptor(row, col.key)?.get)
              Reflect.deleteProperty(row as any, col.key)
          }
        }
    }
  }

  private __getRelationAndInclude(
    col: FieldMetadata<unknown, unknown>,
    loadOptions: LoadOptions<entityType>,
  ) {
    let rel = getRelationFieldInfo(col)
    let incl = (col.options as RelationOptions<any, any, any>)
      .defaultIncluded as any as FindFirstOptionsBase<any>

    const include =
      loadOptions?.include?.[col.key as keyof ObjectMembersOnly<entityType>]
    if (include !== undefined) {
      incl = include as FindOptionsBase<any>
    }
    return { rel, incl }
  }

  /*@internal */

  _findOptionsBasedOnRelation(
    rel: RelationFieldInfo,
    field: FieldMetadata,
    moreFindOptions: FindOptions<any> | undefined,
    row: entityType,
    otherRepo: Repository<unknown>,
  ) {
    let returnNull = false
    let returnUndefined = false
    let where: EntityFilter<any>[] = []
    let findOptions: FindOptions<any> = {}
    let findOptionsSources: FindOptions<any>[] = []

    if (typeof rel.options.findOptions === 'function') {
      findOptionsSources.push(rel.options.findOptions(row))
    } else if (typeof rel.options.findOptions === 'object')
      findOptionsSources.push(rel.options.findOptions)
    if (typeof moreFindOptions === 'object') {
      findOptionsSources.push(moreFindOptions)
    }

    for (const source of findOptionsSources) {
      if (source.where) where.push(source.where)
      for (const key of [
        'limit',
        'include',
        'orderBy',
        'select',
      ] as (keyof FindOptions<any>)[]) {
        //@ts-ignore
        if (source[key]) findOptions[key] = source[key]
      }
    }
    const relFields = rel.getFields()

    const getFieldValue = (key: string) => {
      const ref = getEntityRef(row, false)

      let val =
        rel.type === 'reference' && ref
          ? (ref.fields.find(field.key) as IdFieldRef<entityType, any>).getId()
          : row[key as keyof entityType]
      if (rel.type === 'toOne' || rel.type === 'reference') {
        if (val === null) returnNull = true
        else if (val === undefined) returnUndefined = true
        else if (rel.type === 'reference' && typeof val === 'object')
          val = otherRepo.metadata.idMetadata.getId(val)
      }
      return val
    }
    if (relFields.compoundIdField)
      if (rel.type === 'toMany') {
        where.push({
          [relFields.compoundIdField]: this.metadata.idMetadata.getId(row),
        })
      } else {
        where.push(
          otherRepo.metadata.idMetadata.getIdFilter(
            getFieldValue(relFields.compoundIdField),
          ),
        )
      }

    for (const key in relFields.fields) {
      if (Object.prototype.hasOwnProperty.call(relFields.fields, key)) {
        const val = getFieldValue(relFields.fields[key])
        if (val === null) returnNull = true
        else if (val === undefined) returnUndefined = true
        else where.push({ [key]: val })
      }
    }

    findOptions.where = { $and: where }
    if (
      (rel.type === 'toOne' || rel.type === 'reference') &&
      findOptions.orderBy // I deduce from this that there may be more than one row and we want only the first
    )
      findOptions.limit = 1
    return { findOptions, returnNull, returnUndefined }
  }

  private async _mapRawDataToResult(
    r: any,
    loadFields?: FieldMetadata[],
    excludeRelationMembers?: Set<string>,
    fieldsExcludedBySelect?: Set<string>,
    partialLoad?: PartialLoad,
    snapshotPlans?: SnapshotPlans,
  ) {
    let x = new this._entity(this._remult)
    let helper = new rowHelperImplementation(
      this._info,
      x,
      this,
      this._edp,
      this._remult,
      false,
      excludeRelationMembers,
    )
    helper._fieldsExcludedBySelect = fieldsExcludedBySelect
    Object.defineProperty(x, entityMember, {
      //I've used define property to hide this member from console.lo g
      get: () => helper,
    })
    if (partialLoad && !canLoadPartially(partialLoad, r, x))
      partialLoad = undefined
    await helper.loadDataFrom(r, loadFields, partialLoad)
    const fields =
      partialLoad && !hasOwnKeyIn(x, partialLoad.skipped)
        ? partialLoad.fields
        : undefined
    if (snapshotPlans)
      helper.saveOriginalDataOfRow(r, getSnapshotPlan(snapshotPlans, fields))
    else helper.saveOriginalData(fields)

    return x
  }

  toJson(
    item:
      | entityType
      | entityType[]
      | Promise<entityType>
      | Promise<entityType[]>,
  ): any {
    if (item === undefined || item === null) return item
    if (Array.isArray(item)) return item.map((x) => this.toJson(x))
    if (typeof (item as Promise<any>).then === 'function')
      return (item as Promise<any>).then((x) => this.toJson(x))
    return (
      this.getEntityRef(
        item as entityType,
      ) as rowHelperImplementation<entityType>
    ).toApiJson(true)
  }
  fromJson(x: any[], isNew?: boolean): entityType[]
  fromJson(x: any, isNew?: boolean): entityType
  fromJson(json: any, newRow?: boolean): entityType | entityType[] {
    if (json === null || json === undefined) return json
    if (Array.isArray(json))
      return json.map((item) => this.fromJson(item, newRow))
    let result = new this._entity(this._remult)
    for (const col of this._fieldsOf(json)) {
      const colKey = col.key as keyof entityType
      let ei = getEntitySettings(col.valueType, false)
      if (ei) {
        let val = json[col.key]
        if (typeof val === 'string' || typeof val === 'number')
          result[colKey] = val as any
        else
          result[colKey] = this._remult.repo(col.valueType).fromJson(val) as any
      } else {
        if (json[colKey] !== undefined) {
          result[colKey] = col.valueConverter.fromJson(json[col.key])
        }
      }
    }
    this._fixTypes(result)
    if (newRow) {
      return this.create(result)
    } else {
      let row = new rowHelperImplementation(
        this._info,
        result,
        this,
        this._edp,
        this._remult,
        false,
      )

      Object.defineProperty(result, entityMember, {
        //I've used define property to hide this member from console.lo g
        get: () => row,
      })
      row.id = row.getId()
      row.saveOriginalData()
      row.originalId = row.id
      return result as entityType
    }
  }

  async count(where?: EntityFilter<entityType>): Promise<number> {
    return this._edp.count(await this._translateWhereToFilter(where))
  }
  async deleteMany({
    where,
  }: {
    where: EntityFilter<entityType>
  }): Promise<number> {
    Filter.throwErrorIfFilterIsEmpty(where, 'deleteMany')
    if (this._dataProvider.isProxy) {
      return (this._edp as any as ProxyEntityDataProvider).deleteMany(
        where === 'all' ? 'all' : await this._translateWhereToFilter(where),
      )
    } else {
      if (where === 'all') where = undefined!
      const prepared: {
        ref: rowHelperImplementation<entityType>
        event: LifecycleEvent<entityType>
        doDelete: boolean
      }[] = []
      for await (const item of this.query({ where, aggregate: undefined! })) {
        const ref = getEntityRef(item) as rowHelperImplementation<entityType>
        prepared.push({ ref, ...(await ref.__prepareDelete()) })
      }
      const ids = prepared.filter((x) => x.doDelete).map((x) => x.ref.id)
      if (ids.length) await this._edp.delete(ids)
      for (const x of prepared) await x.ref.__finishDelete(x.event)
      return prepared.length
    }
  }

  private _cache = new Map<string, cacheEntityInfo<entityType>>()
  async findOne(
    pOptions?: FindFirstOptions<entityType>,
    skipOrderByAndLimit = false,
  ) {
    let r: Promise<entityType | undefined>
    let cacheInfo: cacheEntityInfo<entityType> | undefined
    let options = pOptions ?? {}
    if (options.useCache) {
      let f = findOptionsToJson(options, this.metadata)
      let key = JSON.stringify(f)
      cacheInfo = this._cache.get(key)
      if (cacheInfo !== undefined) {
        if (
          cacheInfo.value &&
          this.getEntityRef(cacheInfo.value).wasDeleted()
        ) {
          cacheInfo = undefined
          this._cache.delete(key)
        } else return cacheInfo.promise
      } else {
        cacheInfo = {
          value: undefined,
          promise: undefined,
        }
        this._cache.set(key, cacheInfo)
      }
    }

    r = this.find({ ...options, limit: 1 }, skipOrderByAndLimit).then(
      async (items) => {
        let r: entityType | undefined = undefined
        if (items.length > 0) r = items[0]
        if (!r && options.createIfNotFound) {
          r = this.create()
          if (options.where) {
            await __updateEntityBasedOnWhere(this.metadata, options.where, r)
          }
        }
        return r
      },
    )
    if (cacheInfo) {
      cacheInfo.promise = r = r.then((r) => {
        cacheInfo!.value = r
        return r
      })
    }
    return r
  }
  async findFirst(
    where?: EntityFilter<entityType>,
    options?: FindFirstOptions<entityType>,
    skipOrderByAndLimit = false,
  ): Promise<entityType | undefined> {
    if (!options) options = {}
    if (where) {
      if (options.where) {
        let w = options.where
        options.where = {
          $and: [w, where],
        } as EntityFilter<entityType>
      } else options.where = where
    }
    return this.findOne(options, skipOrderByAndLimit)
  }

  private _fieldsOf(item: any) {
    let keys = Object.keys(item)
    return this.metadata.fields.toArray().filter((x) => keys.includes(x.key))
  }

  create(item?: Partial<MembersOnly<entityType>>): entityType {
    let r = new this._entity(this._remult)
    if (item) {
      for (const field of this._fieldsOf(item)) {
        const key = field.key as keyof Partial<MembersOnly<entityType>>
        r[key] = item[key] as any
      }
      this._fixTypes(r)
    }
    if (this._defaultFindOptions?.where) {
      __updateEntityBasedOnWhere(
        this.metadata,
        this._defaultFindOptions.where,
        r,
      )
      this._fixTypes(r)
    }

    let z = this.getEntityRef(r)

    return r
  }
  async _fixTypes(item: any) {
    for (const field of this._fieldsOf(item)) {
      const val = item[field.key]
      if (val !== null && val !== undefined) {
        if (field.valueType === Date && !(val instanceof Date))
          item[field.key] = field.valueConverter.fromJson(
            field.valueConverter.toJson(val),
          )
        else
          for (const [type, typeName] of [
            [String, 'string'],
            [Number, 'number'],
            [Boolean, 'boolean'],
          ]) {
            if (field.valueType === type && typeof val !== typeName)
              item[field.key] = field.valueConverter.fromJson(
                field.valueConverter.toJson(val),
              )
          }
      }
    }
    return item
  }

  findId(
    id: any,
    options?: FindFirstOptionsBase<entityType>,
  ): Promise<entityType | undefined | null> {
    if (id === null || id === undefined) return Promise.resolve(null)
    if (typeof id !== 'string' && typeof id !== 'number')
      throw new Error(
        'id can be either number or string, but got: ' + typeof id,
      )
    return this.findFirst(
      {},
      {
        ...options,
        where: this.metadata.idMetadata.getIdFilter(id),
      },
      true,
    )
  }

  async findIdOrThrow(
    id: any,
    options?: FindFirstOptionsBase<entityType>,
  ): Promise<entityType> {
    const row = await this.findId(id, options)
    if (!row) throw new EntityError(this._notFoundError(id))
    return row
  }

  async findFirstOrThrow(
    where?: EntityFilter<entityType>,
    options?: FindFirstOptions<entityType>,
  ): Promise<entityType> {
    const row = await this.findFirst(where, options)
    if (!row) throw new EntityError(this._noMatchError())
    return row
  }

  async findOneOrThrow(
    options?: FindFirstOptions<entityType>,
  ): Promise<entityType> {
    const row = await this.findOne(options)
    if (!row) throw new EntityError(this._noMatchError())
    return row
  }

  async _translateWhereToFilter(
    where?: EntityFilter<entityType>,
  ): Promise<Filter> {
    let safeWhere = where ?? {}
    if (this._defaultFindOptions?.where) {
      let z = safeWhere
      safeWhere = {
        $and: [z, this._defaultFindOptions?.where],
      } as EntityFilter<entityType>
    }
    if (!this._dataProvider.isProxy) {
      if (this.metadata.options.backendPreprocessFilter) {
        safeWhere = await this.metadata.options.backendPreprocessFilter(
          safeWhere,
          {
            metadata: this.metadata,
            getFilterPreciseValues: (filter: EntityFilter<entityType>) =>
              Filter.getPreciseValues(this.metadata, filter || safeWhere),
          },
        )
      }
      if (this.metadata.options.backendPrefilter) {
        let z = safeWhere
        safeWhere = {
          $and: [
            z,
            await Filter.resolve(this.metadata.options.backendPrefilter),
          ],
        } as EntityFilter<entityType>
      }
    }
    let r = await Filter.fromEntityFilter(this.metadata, safeWhere)
    if (r && !this._dataProvider.isProxy) {
      r = await Filter.translateCustomWhere(r, this.metadata, this._remult)
    }
    return r
  }
}

export type EntityOptionsFactory = (remult: Remult) => EntityOptions

export function createOldEntity<T>(entity: ClassType<T>, remult: Remult) {
  let r: columnInfo[] = remultStatic.columnsOfType.get(entity)!
  if (!r) remultStatic.columnsOfType.set(entity, (r = []))

  let info = getEntitySettings(entity)!(remult)
  let key = getEntityKey(entity)

  let base = Object.getPrototypeOf(entity)
  while (base != null) {
    let baseCols = remultStatic.columnsOfType.get(base)
    if (baseCols) {
      r.unshift(...baseCols.filter((x) => !r.find((y) => y.key == x.key)))
    }

    let baseSettingsFactory = getEntitySettings(base, false)
    if (baseSettingsFactory) {
      let baseSettings = baseSettingsFactory(remult)
      info = { ...baseSettings, ...info }
      let functions: (keyof EntityOptions<T>)[] = [
        'saving',
        'saved',
        'deleting',
        'deleted',
        'validation',
      ]
      for (const key of functions) {
        if (baseSettings[key] && baseSettings[key] !== info[key]) {
          let x = info[key]
          //@ts-ignore
          info[key] = async (a, b) => {
            //@ts-ignore
            await x(a, b)
            //@ts-ignore
            await baseSettings[key](a, b)
          }
        }
      }
    }
    base = Object.getPrototypeOf(base)
  }

  return new EntityFullInfo<T>(
    prepareColumnInfo(r, remult),
    info as EntityOptions<T>,
    remult,
    entity,
    key,
  )
}

// Same result as JSON.parse(JSON.stringify(val)), without the round trip for primitives.
function jsonCopy(val: any) {
  switch (typeof val) {
    case 'string':
    case 'boolean':
      return val
    case 'number':
      return Number.isFinite(val) ? val + 0 : null
  }
  return JSON.parse(JSON.stringify(val))
}

// What a partial `select` lets a row load skip: `skipped` fields have no data, no relation and no lookup.
// Skipping one is only the same as loading it when neither the raw row nor the instance holds anything for it.
interface PartialLoad {
  prototype: any
  selected: Set<string>
  fields: FieldMetadata[]
  skipped: Set<string>
}
function buildPartialLoad(
  prototype: any,
  allFields: FieldMetadata[],
  selected: Set<string>,
): PartialLoad | undefined {
  const fields: FieldMetadata[] = []
  const skipped = new Set<string>()
  for (const f of allFields) {
    if (
      selected.has(f.key) ||
      getEntitySettings(f.valueType, false) ||
      getRelationFieldInfo(f)
    )
      fields.push(f)
    else if (f.key in prototype) return undefined
    else skipped.add(f.key)
  }
  // The per row checks cost about as much as loading a few fields.
  if (skipped.size < 16) return undefined
  return { prototype, selected, fields, skipped }
}
function canLoadPartially(p: PartialLoad, rawRow: any, instance: any) {
  if (Object.getPrototypeOf(instance) !== p.prototype) return false
  const proto = Object.getPrototypeOf(rawRow)
  if (proto !== Object.prototype && proto !== null) return false
  for (const key of Object.getOwnPropertyNames(rawRow))
    if (!p.selected.has(key)) return false
  return true
}
function hasOwnKeyIn(o: any, keys: Set<string>) {
  for (const key of Object.getOwnPropertyNames(o))
    if (keys.has(key)) return true
  return false
}

// How a loaded row keeps its original values. The `lazy` fields are plain fields whose built in converter gives a
// primitive back unchanged: their originals are read from the data provider's row when first asked for.
// Everything else (dates, json, custom converters, lookups, relations) is copied when the row is loaded.
interface SnapshotPlan {
  prototype: any
  fields?: FieldMetadata[]
  eager: FieldMetadata[]
  lazy: columnDefsImpl[]
  // set when something other than the load may have written to the instance
  compareToInstance: boolean
  checkedFirstRow?: boolean
}
interface SnapshotPlans {
  prototype: any
  allFields: FieldMetadata[]
  all?: SnapshotPlan
  partial?: SnapshotPlan
}
function getSnapshotPlan(plans: SnapshotPlans, fields?: FieldMetadata[]) {
  const which = fields ? 'partial' : 'all'
  let plan = plans[which]
  if (!plan) {
    plan = plans[which] = {
      prototype: plans.prototype,
      fields,
      eager: [],
      lazy: [],
      compareToInstance: plans.allFields.some(
        (f) => f.options.serverExpression,
      ),
    }
    for (const f of fields ?? plans.allFields) {
      if (
        f instanceof columnDefsImpl &&
        f._copiesPrimitivesAsIs() &&
        !getEntitySettings(f.valueType, false) &&
        !getRelationFieldInfo(f) &&
        !(f.key in plans.prototype)
      )
        plan.lazy.push(f)
      else plan.eager.push(f)
    }
  }
  return plan
}
function canSnapshotLazily(plan: SnapshotPlan, rawRow: any, instance: any) {
  if (!plan.lazy.length) return false
  if (Object.getPrototypeOf(instance) !== plan.prototype) return false
  const proto = Object.getPrototypeOf(rawRow)
  if (proto !== Object.prototype && proto !== null) return false
  if (!plan.checkedFirstRow) {
    plan.checkedFirstRow = true
    // a field the entity defines with its own getter or setter may not hold what was loaded into it
    for (const col of plan.lazy)
      if (Object.getOwnPropertyDescriptor(instance, col.key)?.set)
        plan.compareToInstance = true
  }
  for (const col of plan.lazy) {
    const val = rawRow[col.key]
    switch (typeof val) {
      case 'string':
      case 'number':
      case 'boolean':
      case 'undefined':
        break
      default:
        if (val !== null) return false
    }
    if (plan.compareToInstance && instance[col.key] !== val) return false
  }
  return true
}

abstract class rowHelperBase<T> {
  _error?: string
  get error() {
    this._subscribers?.reportObserved()
    return this._error
  }
  set error(val: string | undefined) {
    this._error = val
    this._subscribers?.reportChanged()
  }
  /** Fields left out by a partial `select` - they were never loaded, so they
   * must not be serialized by {@link toApiJson}. */
  _fieldsExcludedBySelect?: Set<string>
  constructor(
    protected fieldsMetadata: FieldMetadata[],
    public instance: T,
    public remult: Remult,
    public isNewRow: boolean,
    excludeRelationMembers?: Set<string>,
  ) {
    {
      let fac = remult as RemultProxy
      if (fac != null && fac.iAmRemultProxy) {
        remult = remultStatic.remultFactory()
      }
    }
    for (const col of fieldsMetadata) {
      let ei = getEntitySettings(col.valueType, false)

      if (ei && remult) {
        let lookup = new LookupColumn<T>(
          remult.repo(col.valueType) as RepositoryImplementation<T>,
          Boolean(getRelationFieldInfo(col)),
          col.allowNull,
        )
        this.lookups.set(col.key, lookup)
        let val = instance[col.key as keyof T]
        let refImpl: FieldRefImplementation<any, any>
        Object.defineProperty(instance, col.key, {
          get: () => {
            if (this._subscribers) {
              this._subscribers.reportObserved()
              if (!refImpl) {
                refImpl = this.fields.find(col.key) as FieldRefImplementation<
                  T,
                  any
                >
                if (!refImpl._subscribers) {
                  refImpl._subscribers = new SubscribableImp()
                }
              }
              refImpl._subscribers!.reportObserved()
            }
            return lookup.item
          },
          set: (val) => {
            lookup.set(val)
            this._subscribers?.reportChanged()
            if (!refImpl) {
              refImpl = this.fields.find(col.key) as FieldRefImplementation<
                T,
                any
              >
              if (!refImpl._subscribers) {
                refImpl._subscribers = new SubscribableImp()
              }
            }
            refImpl._subscribers!.reportChanged()
          },
          enumerable: !excludeRelationMembers?.has(col.key),
        })
        lookup.set(val as any)
      } else {
        const rel = getRelationFieldInfo(col)
        if (rel?.type === 'toOne') {
          let hasVal = (instance as any).hasOwnProperty(col.key)
          let val = instance[col.key as keyof T]
          if (isNewRow && !val) hasVal = false
          Object.defineProperty(instance, col.key, {
            get: () => {
              return val
            },
            set: (newVal) => {
              val = newVal
              if (newVal === undefined) return

              const op = col.options as RelationOptions<any, any, any>

              if (op.field) {
                this.instance[op.field as keyof T] =
                  rel.toRepo.metadata.idMetadata.getId(newVal)
              }
              if (op.fields) {
                for (const key in op.fields) {
                  if (Object.prototype.hasOwnProperty.call(op.fields, key)) {
                    const element = op.fields[key]!
                    this.instance[element as keyof T] =
                      newVal == null ? null : newVal[key]
                  }
                }
              }
            },
            enumerable: !excludeRelationMembers?.has(col.key),
          })
          if (hasVal) instance[col.key as keyof T] = val
        }
      }
    }
  }

  _subscribers?: SubscribableImp
  subscribe(listener: RefSubscriber): Unsubscribe {
    this.initSubscribers()
    return this._subscribers!.subscribe(listener)
  }
  _isLoading = false
  initSubscribers() {
    if (!this._subscribers) {
      this._subscribers = new SubscribableImp()
      const safeSubscribers = this._subscribers!
      for (const col of this.fieldsMetadata) {
        let ei = getEntitySettings(col.valueType, false)
        let refImpl = this.fields.find(col.key) as FieldRefImplementation<
          T,
          any
        >
        refImpl._subscribers = new SubscribableImp()
        if ((ei && this.remult) || getRelationFieldInfo(col)) {
        } else {
          let val = this.instance[col.key as keyof T]

          Object.defineProperty(this.instance, col.key, {
            get: () => {
              safeSubscribers.reportObserved()
              refImpl._subscribers!.reportObserved()
              return val
            },
            set: (value) => {
              val = value
              safeSubscribers.reportChanged()
              refImpl._subscribers!.reportChanged()
            },
            enumerable: true,
          })
        }
      }
    }
  }

  get isLoading() {
    this._subscribers?.reportObserved()
    return this._isLoading
  }
  set isLoading(val: boolean) {
    this._isLoading = val
    this._subscribers?.reportChanged()
  }

  lookups = new Map<string, LookupColumn<any>>()
  async waitLoad() {
    await promiseAll([...this.lookups.values()], (x) => x.waitLoad())
  }
  errors?: { [key: string]: string | undefined }
  protected __assertValidity() {
    if (this.hasErrors()) throw this.buildErrorInfoObject()
  }
  buildErrorInfoObject() {
    let error: ErrorInfo = {
      modelState: Object.assign({}, this.errors),
      message: this.error,
    }
    if (!error.message) {
      for (const col of this.fieldsMetadata) {
        if (this.errors?.[col.key]) {
          error.message =
            this.fields[col.key as keyof T].metadata.label +
            ': ' +
            this.errors[col.key]
          this.error = error.message
          break
        }
      }
    }
    return new EntityError(error)
  }

  abstract get fields(): FieldsRef<T>
  catchSaveErrors(err: any): any {
    let e = err

    if (e instanceof Promise) {
      return e.then((x) => this.catchSaveErrors(x))
    }
    if (e.error) {
      e = e.error
    }

    if (e.message) this.error = e.message
    else if (e.Message) this.error = e.Message
    else this.error = e
    let s = e.modelState
    if (!s) s = e.ModelState
    if (s) {
      this.errors = s
    }
    throw err
  }
  __clearErrorsAndReportChanged() {
    this.errors = undefined
    this.error = undefined
    this._reportChangedToEntityAndFields()
  }
  _reportChangedToEntityAndFields() {
    if (this._subscribers)
      batchRefChanges(() => {
        this._subscribers!.reportChanged()
        for (const field of this.fields) {
          let ref = field as FieldRefImplementation<T, any>
          ref._subscribers!.reportChanged()
        }
      })
  }
  hasErrors(): boolean {
    this._subscribers?.reportObserved()
    return !!this.error || this.errors != undefined
  }
  copyDataToObject(isNew: boolean = false, fields = this.fieldsMetadata) {
    let d: any = {}
    for (const col of fields) {
      let lu = this.lookups.get(col.key)
      let val: any = undefined
      const rel = getRelationFieldInfo(col)
      if (lu) val = lu.id
      else val = this.instance[col.key as keyof T]
      if (
        rel &&
        isNew &&
        !col.allowNull &&
        (val === undefined || val === null)
      ) {
        if (rel.toRepo.metadata.idMetadata.field.valueType === Number) val = 0
        else val = ''
      }
      if (!rel || rel.type === 'reference') {
        if (val !== undefined) {
          if (col instanceof columnDefsImpl) val = col._copyValue(val)
          else {
            val = col.valueConverter.toJson(val)
            if (val !== undefined && val !== null)
              val = col.valueConverter.fromJson(jsonCopy(val))
          }
        }
        d[col.key] = val
      }
    }
    return d
  }
  private _originalValues: any = {}
  private _originalsRow: any = undefined
  private _originalsPlan?: SnapshotPlan = undefined
  get originalValues(): any {
    const rawRow = this._originalsRow
    if (rawRow !== undefined) {
      this._originalsRow = undefined
      for (const col of this._originalsPlan!.lazy) {
        const val = rawRow[col.key]
        this._originalValues[col.key] =
          val === undefined ? val : col._copyValue(val)
      }
    }
    return this._originalValues
  }
  set originalValues(value: any) {
    this._originalsRow = undefined
    this._originalValues = value
  }
  saveOriginalData(fields?: FieldMetadata[]) {
    this.originalValues = this.copyDataToObject(false, fields)
    this.saveMoreOriginalData()
  }
  saveOriginalDataOfRow(rawRow: any, plan: SnapshotPlan) {
    if (!canSnapshotLazily(plan, rawRow, this.instance))
      return this.saveOriginalData(plan.fields)
    this._originalValues = plan.eager.length
      ? this.copyDataToObject(false, plan.eager)
      : {}
    this._originalsRow = rawRow
    this._originalsPlan = plan
    this.saveMoreOriginalData()
  }
  saveMoreOriginalData() {}
  async validate() {
    this.__clearErrorsAndReportChanged()
    if (classValidatorValidate)
      await classValidatorValidate(this.instance, this)
    await this.__performColumnAndEntityValidations()
    if (this.hasErrors()) return this.buildErrorInfoObject()
    else return undefined
  }
  async __validateEntity() {
    this.__clearErrorsAndReportChanged()
    if (classValidatorValidate)
      await classValidatorValidate(this.instance, this)
    await this.__performColumnAndEntityValidations()
    this.__assertValidity()
  }
  async __performColumnAndEntityValidations() {}
  toApiJson(includeRelatedEntities = false, notJustApi = false) {
    let result: any = {}
    for (const col of this.fieldsMetadata) {
      // A field excluded by `select` was never loaded. Running it through
      // valueConverter.toJson would emit a value ('' for dates and most custom
      // converters) that the caller can't tell apart from a real empty value.
      if (this._fieldsExcludedBySelect?.has(col.key)) continue
      if (notJustApi || !this.remult || col.includedInApi(this.instance!)) {
        let val
        let lu = this.lookups.get(col.key)
        let disable = false
        if (lu)
          if (includeRelatedEntities) {
            val = lu.toJson()
            disable = true
            result[col.key] = val
          } else val = lu.id
        else {
          if (getRelationFieldInfo(col) && !includeRelatedEntities) {
            disable = true
          } else {
            val = this.instance[col.key as keyof T]
            if (!this.remult) {
              if (val) {
                let eo = getEntitySettings(val.constructor as any, false)
                if (eo) {
                  val = getEntityRef(val).getId()
                }
              }
            }
          }
        }
        if (!disable) result[col.key] = col.valueConverter.toJson(val)
      }
    }
    return result
  }

  async _updateEntityBasedOnApi(body: any, ignoreApiAllowed = false) {
    let keys = Object.keys(body)
    for (const col of this.fieldsMetadata) {
      if (keys.includes(col.key))
        if (col.includedInApi(this.instance!)) {
          if (
            !this.remult ||
            ignoreApiAllowed ||
            col.apiUpdateAllowed(this.instance!)
          ) {
            let lu = this.lookups.get(col.key)
            if (lu) lu.id = body[col.key]
            else
              this.instance[col.key as keyof T] = col.valueConverter.fromJson(
                body[col.key],
              ) as any
          }
        }
    }
    await promiseAll(
      [...this.fields].filter((f) => !getRelationFieldInfo(f.metadata)),
      (x) => x.load(),
    )
  }
}

export class rowHelperImplementation<T>
  extends rowHelperBase<T>
  implements EntityRef<T>
{
  async _updateResultsFromServerAction(rowInfo: packedRowInfo) {
    await this._updateEntityBasedOnApi(rowInfo!.data, true)
    if (this._isNew != rowInfo.isNewRow) {
      this._isNew = rowInfo!.isNewRow
      this.originalId = rowInfo!.id
    }
    if (!rowInfo.wasChanged) this.originalValues = this.copyDataToObject()
  }
  constructor(
    private info: EntityFullInfo<T>,
    instance: T,
    private repo: RepositoryImplementation<T>,
    private edp: EntityDataProvider,
    remult: Remult,
    private _isNew: boolean,
    excludeRelationMembers?: Set<string>,
  ) {
    super(info.fieldsMetadata, instance, remult, _isNew, excludeRelationMembers)
    this.repository = repo as Repository<unknown>
    this.metadata = info
    if (_isNew) {
      for (const col of info.fieldsMetadata) {
        const colKey = col.key as keyof T
        if (col.options.defaultValue && instance[colKey] === undefined) {
          if (typeof col.options.defaultValue === 'function') {
            instance[colKey] = col.options.defaultValue(instance) as any
          } else if (!instance[colKey])
            instance[colKey] = col.options.defaultValue as T[keyof T]
        }
      }
    }
    if (this.info.entityInfo.entityRefInit)
      this.info.entityInfo.entityRefInit(this, instance)
    if (Remult.entityRefInit) Remult.entityRefInit(this, instance)
  }
  repository: Repository<unknown>
  clone() {
    const data = this.toApiJson(true, true)
    return this.repo.fromJson(data, this.isNew())
  }

  get relations(): RepositoryRelations<T> {
    return this.repo.relations(this.instance)
  }
  get apiUpdateAllowed() {
    return this.remult.isAllowedForInstance(
      this.instance,
      this.metadata.options.allowApiUpdate,
    )
  }
  get apiDeleteAllowed() {
    return this.remult.isAllowedForInstance(
      this.instance,
      this.metadata.options.allowApiDelete,
    )
  }
  get apiInsertAllowed() {
    return this.remult.isAllowedForInstance(
      this.instance,
      this.metadata.options.allowApiInsert,
    )
  }
  metadata: EntityMetadata<T>
  getId() {
    const getVal = (y: FieldMetadata) => {
      let z = this.lookups.get(y.key)
      if (z) return z.id
      return this.instance[y.key as keyof T]
    }
    if (this.metadata.idMetadata.field instanceof CompoundIdField)
      return this.metadata.idMetadata.field.getId(getVal)
    return getVal(this.metadata.idMetadata.field) as any
  }
  saveMoreOriginalData() {
    this.originalId = this.getId()
  }

  private _wasDeleted = false

  wasDeleted(): boolean {
    this._subscribers?.reportObserved()
    return this._wasDeleted
  }

  undoChanges() {
    this.loadDataFrom(this.originalValues)
    this.__clearErrorsAndReportChanged()
  }
  async reload(): Promise<T> {
    await this.edp
      .find({ where: await this.getIdFilter() })
      .then(async (newData) => {
        if (newData.length === 0) throw this.repo._notFoundError(this.id)
        await this.loadDataFrom(newData[0])
        this.saveOriginalData()
      })
    this._reportChangedToEntityAndFields()
    return this.instance
  }

  private _columns?: FieldsRef<T>

  get fields(): FieldsRef<T> {
    if (!this._columns) {
      let _items: FieldRefImplementation<T, unknown>[] = []
      let r = {
        //@ts-ignore
        find: (c: FieldMetadata<T> | string) =>
          //@ts-ignore
          r[typeof c === 'string' ? c : c.key],
        [Symbol.iterator]: () => _items[Symbol.iterator](),
        toArray: () => _items,
      }
      for (const c of this.info.fieldsMetadata) {
        _items.push(
          //@ts-ignore
          (r[c.key] = new FieldRefImplementation<T, unknown>(
            c.options,
            c,
            this.instance,
            this,
            this,
          )),
        )
      }

      this._columns = r as unknown as FieldsRef<T>
    }
    return this._columns
  }
  private _saving = false
  async save(
    options: InsertOrUpdateOptions | undefined,
    onlyTheseFieldsSentOnlyInTheCaseOfProxySaveWithPartialObject?: string[],
  ): Promise<T> {
    try {
      if (this._saving)
        throw new Error('cannot save while entity is already saving')
      this._saving = true
      if (this.wasDeleted()) throw new Error('cannot save a deleted row')
      this.isLoading = true
      if (
        onlyTheseFieldsSentOnlyInTheCaseOfProxySaveWithPartialObject ===
        undefined
      )
        // no need
        await this.__validateEntity()
      let doNotSave = false

      let e = this.buildLifeCycleEvent(() => (doNotSave = true))
      if (!this.repo._dataProvider.isProxy) {
        for (const col of this.fields) {
          if (col.metadata.options.saving)
            await col.metadata.options.saving(this.instance, col, e as any)
        }
        if (this.info.entityInfo.saving) {
          await this.info.entityInfo.saving(this.instance, e)
        }
      }
      this.__assertValidity()

      let d = this.copyDataToObject(this.isNew())
      let ignoreKeys: string[] = []
      for (const field of this.metadata.fields) {
        if (
          field.dbReadOnly ||
          (onlyTheseFieldsSentOnlyInTheCaseOfProxySaveWithPartialObject !==
            undefined &&
            !onlyTheseFieldsSentOnlyInTheCaseOfProxySaveWithPartialObject.includes(
              field.key,
            ))
        ) {
          d[field.key] = undefined
          ignoreKeys.push(field.key)
          let f = this.fields.find(field)
          f.value = f.originalValue
        }
      }

      //if (this.info.idMetadata.field instanceof CompoundIdField) delete d.id
      let updatedRow: any
      let isNew = this.isNew()
      try {
        this._subscribers?.reportChanged()
        if (this.isNew()) {
          if (doNotSave && options?.select !== 'none') {
            updatedRow = (updatedRow = await this.edp.find({
              where: await this.getIdFilter(),
            }))[0]
          } else updatedRow = (await this.edp.insert([d], options))[0]
        } else {
          let changesOnly: any = {}
          let wasChanged = false
          for (const key in d) {
            if (Object.prototype.hasOwnProperty.call(d, key)) {
              const element = d[key]
              if (
                this.fields.find(key).valueChanged() &&
                !ignoreKeys.includes(key) &&
                element !== undefined
              ) {
                changesOnly[key] = element
                wasChanged = true
              }
            }
          }
          if (!wasChanged) return this.instance
          if (doNotSave) {
            if (options?.select !== 'none')
              updatedRow = (
                await this.edp.find({ where: await this.getIdFilter() })
              )[0]
          } else {
            if (this.id === undefined)
              throw new Error('Invalid operation, id is undefined')

            updatedRow = await this.edp.update(this.id, changesOnly, options)
          }
        }
        if (updatedRow) await this.loadDataFrom(updatedRow)
        e.id = this.getId()
        if (!this.repo._dataProvider.isProxy) {
          if (this.info.entityInfo.saved)
            await this.info.entityInfo.saved(this.instance, e)
          if (this.repo.listeners)
            for (const listener of this.repo.listeners) {
              await listener.saved?.(this.instance, isNew)
            }
        }
        this.repo._remult.liveQueryPublisher.itemChanged(
          this.repo.metadata.key,
          [{ id: this.getId(), oldId: this.getOriginalId(), deleted: false }],
        )
        this.saveOriginalData()
        this._isNew = false
        return this.instance
      } catch (err) {
        throw await this.catchSaveErrors(err)
      }
    } finally {
      this.isLoading = false
      this._reportChangedToEntityAndFields()
      this._saving = false
    }
  }
  async processInsertResponseDto(updatedRow: any): Promise<T> {
    try {
      if (updatedRow) await this.loadDataFrom(updatedRow)
      const e = this.buildLifeCycleEvent()
      e.id = this.getId()
      if (!this.repo._dataProvider.isProxy) {
        if (this.info.entityInfo.saved)
          await this.info.entityInfo.saved(this.instance, e)
        if (this.repo.listeners)
          for (const listener of this.repo.listeners) {
            await listener.saved?.(this.instance, true)
          }
      }
      this.repo._remult.liveQueryPublisher.itemChanged(
        this.repo.metadata.key,
        [{ id: this.getId(), oldId: this.getOriginalId(), deleted: false }],
      )
      this.saveOriginalData()
      this._isNew = false
      return this.instance
    } catch (err) {
      throw await this.catchSaveErrors(err)
    }
  }
  async buildDtoForInsert(): Promise<any | null> {
    await this.__validateEntity()
    let skip = false
    const e = this.buildLifeCycleEvent(() => {
      skip = true
    })
    if (!this.repo._dataProvider.isProxy) {
      for (const col of this.fields) {
        if (col.metadata.options.saving)
          await col.metadata.options.saving(this.instance, col, e as any)
      }
      if (this.info.entityInfo.saving) {
        await this.info.entityInfo.saving(this.instance, e)
      }
    }
    this.__assertValidity()

    let d = this.copyDataToObject(this.isNew())
    for (const field of this.metadata.fields) {
      if (field.dbReadOnly) {
        d[field.key] = undefined
        let f = this.fields.find(field)
        f.value = f.originalValue
      }
    }
    if (skip) return null
    return d
  }

  private buildLifeCycleEvent(preventDefault: VoidFunction = () => {}) {
    const self = this
    return {
      isNew: self.isNew(),
      fields: self.fields,
      id: self.getId(),
      originalId: self.getOriginalId(),
      metadata: self.repo.metadata,
      repository: self.repo,
      preventDefault: () => preventDefault(),
      relations: self.repo.relations(self.instance),
    } satisfies LifecycleEvent<T>
  }

  private async getIdFilter(): Promise<Filter> {
    return await this.repo._translateWhereToFilter(
      this.repo.metadata.idMetadata.getIdFilter(this.id),
    )
  }

  async delete() {
    try {
      const { doDelete, event } = await this.__prepareDelete()
      if (doDelete) await this.edp.delete([this.id])
      await this.__finishDelete(event)
    } catch (err) {
      throw await this.catchSaveErrors(err)
    }
  }
  //@internal
  async __prepareDelete() {
    this.__clearErrorsAndReportChanged()
    let doDelete = true
    const event = this.buildLifeCycleEvent(() => (doDelete = false))
    if (!this.repo._dataProvider.isProxy) {
      if (this.info.entityInfo.deleting)
        await this.info.entityInfo.deleting(this.instance, event)
    }
    this.__assertValidity()
    if (doDelete && this.id === undefined)
      throw new Error('Invalid operation, id is undefined')
    return { doDelete, event }
  }
  //@internal
  async __finishDelete(e: LifecycleEvent<T>) {
    if (!this.repo._dataProvider.isProxy) {
      if (this.info.entityInfo.deleted)
        await this.info.entityInfo.deleted(this.instance, e)
    }

    if (this.repo.listeners)
      for (const listener of this.repo.listeners) {
        await listener.deleted?.(this.instance)
      }
    this.repo._remult.liveQueryPublisher.itemChanged(this.repo.metadata.key, [
      { id: this.getId(), oldId: this.getOriginalId(), deleted: true },
    ])

    this._wasDeleted = true
  }

  async loadDataFrom(
    data: any,
    loadItems?: FieldMetadata[],
    partial?: PartialLoad,
  ) {
    batchRefChanges(() => {
      if (partial)
        for (const key of Object.getOwnPropertyNames(this.instance))
          if (partial.skipped.has(key))
            if (!Reflect.deleteProperty(this.instance as object, key))
              this.instance[key as keyof T] = undefined!
      for (const col of partial ? partial.fields : this.info.fieldsMetadata) {
        if (this.lookups.has(col.key) || getRelationFieldInfo(col)) continue
        if (data[col.key] === undefined) {
          if (!Reflect.deleteProperty(this.instance as object, col.key))
            this.instance[col.key as keyof T] = undefined!
        } else this.instance[col.key as keyof T] = data[col.key]
      }
    })
    if (this.lookups.size)
      for (const col of this.info.fields) {
        let lu = this.lookups.get(col.key)
        if (lu) {
          lu.id = data[col.key]
          if (loadItems === undefined) {
            if (!col.options.lazy && !getRelationFieldInfo(col))
              await lu.waitLoad()
          } else {
            if (loadItems.includes(col)) await lu.waitLoad()
          }
        }
      }
    const calc = this.calcServerExpression()
    if (calc) await calc
    this.id = this.getId()
  }
  id?: any
  originalId?: any
  public getOriginalId() {
    return this.originalId
  }

  // Returns nothing when there is nothing to calculate, so loading a row does not wait for it.
  private calcServerExpression() {
    if (!this.repo._dataProvider.isProxy) {
      //y2 should be changed to be based on data provider - consider naming
      const fields = this.info.fieldsMetadata
      for (let i = 0; i < fields.length; i++)
        if (fields[i].options.serverExpression)
          return this.calcServerExpressionFrom(i)
    }
    return undefined
  }
  private async calcServerExpressionFrom(start: number) {
    const fields = this.info.fieldsMetadata
    for (let i = start; i < fields.length; i++) {
      const col = fields[i]
      if (
        col.options.serverExpression &&
        !this._fieldsExcludedBySelect?.has(col.key)
      ) {
        const result = (await col.options.serverExpression(
          this.instance,
        )) as any
        if (result !== undefined) this.instance[col.key as keyof T] = result
      }
    }
  }

  isNew(): boolean {
    this._subscribers?.reportObserved()
    return this._isNew
  }
  wasChanged(): boolean {
    this._subscribers?.reportObserved()
    for (const col of this.fields) {
      const rel = getRelationFieldInfo(col.metadata)
      if (!rel || rel.type == 'reference') if (col.valueChanged()) return true
    }
    return false
  }

  async __performColumnAndEntityValidations() {
    for (const c of this.fieldsMetadata) {
      if (c.options.validate) {
        let col = new FieldRefImplementation<T, unknown>(
          c.options,
          c,
          this.instance,
          this,
          this,
        )
        await col.__performValidation()
      }
    }

    if (this.info.entityInfo.validation) {
      let e = this.buildLifeCycleEvent(() => {})
      await this.info.entityInfo.validation(this.instance, e)
    }
    if (this.repo.listeners)
      for (const listener of this.repo.listeners) {
        await listener.validating?.(this.instance)
      }
  }
}
const controllerColumns = Symbol.for('controllerColumns')
function prepareColumnInfo(
  r: columnInfo[],
  remult: Remult,
): FieldOptions<unknown, unknown>[] {
  return r.map((x) => decorateColumnSettings(x.settings(remult), remult))
}

export function getFields<fieldsContainerType>(
  container: fieldsContainerType,
  remult?: Remult,
) {
  return getControllerRef(container, remult).fields
}
export function getControllerRef<fieldsContainerType>(
  container: fieldsContainerType,
  remultArg?: Remult,
): ControllerRef<fieldsContainerType> {
  const remultVar = remultArg || defaultRemult
  //@ts-ignore
  let result = container[
    controllerColumns
  ] as controllerRefImpl<fieldsContainerType>
  //@ts-ignore
  if (!result) result = container[entityMember]
  if (!result) {
    let columnSettings: columnInfo[] = remultStatic.columnsOfType.get(
      (container as any).constructor,
    )!
    if (!columnSettings)
      remultStatic.columnsOfType.set(
        (container as any).constructor,
        (columnSettings = []),
      )
    let base = Object.getPrototypeOf((container as any).constructor)
    while (base != null) {
      let baseCols = remultStatic.columnsOfType.get(base)
      if (baseCols) {
        columnSettings.unshift(
          ...baseCols.filter(
            (x) => !columnSettings.find((y) => y.key == x.key),
          ),
        )
      }
      base = Object.getPrototypeOf(base)
    }
    //@ts-ignore
    container[controllerColumns] = result = new controllerRefImpl(
      prepareColumnInfo(columnSettings, remultVar).map(
        (x) =>
          new columnDefsImpl(
            x as FieldOptions<unknown, unknown>,
            undefined!, //TODO - not sure
            remultVar,
          ),
      ) as any,
      container,
      remultVar,
    )
  }
  return result
}

export class controllerRefImpl<T = unknown>
  extends rowHelperBase<T>
  implements ControllerRef<T>
{
  constructor(columnsInfo: FieldMetadata[], instance: any, remult: Remult) {
    super(columnsInfo, instance, remult, false)

    let _items: FieldRefImplementation<any, any>[] = []
    let r: any = {
      find: (c: FieldMetadata<T> | string) =>
        r[typeof c === 'string' ? c : c.key],
      [Symbol.iterator]: () => _items[Symbol.iterator](),
      toArray: () => _items,
    }

    for (const col of columnsInfo) {
      _items.push(
        (r[col.key] = new FieldRefImplementation<any, any>(
          col.options,
          col,
          instance,
          undefined,
          this,
        )),
      )
    }

    this.fields = r as unknown as FieldsRef<T>
  }
  async __performColumnAndEntityValidations() {
    for (const col of this.fields) {
      if (col instanceof FieldRefImplementation) {
        await col.__performValidation()
      }
    }
  }
  fields: FieldsRef<T>
}
export class FieldRefImplementation<entityType, valueType>
  implements FieldRef<entityType, valueType>
{
  constructor(
    private settings: FieldOptions,
    public metadata: FieldMetadata<valueType, entityType>,
    public container: any,
    private helper: EntityRef<entityType> | undefined,
    private rowBase: rowHelperBase<entityType>,
  ) {
    this.target = this.settings.target
    this.entityRef = this.helper! //todo - I'm not sure this is correct in the case of ControllerInstance
  }
  _subscribers?: SubscribableImp
  subscribe(listener: RefSubscriber): Unsubscribe {
    if (!this._subscribers) {
      this.rowBase.initSubscribers()
    }
    return this._subscribers!.subscribe(listener)
  }
  valueIsNull(): boolean {
    this.reportObserved()
    let lu = this.rowBase.lookups.get(this.metadata.key)
    if (lu) {
      return lu.id === undefined || lu.id === null
    }
    return this.value === null
  }
  originalValueIsNull(): boolean {
    this.reportObserved()
    let lu = this.rowBase.lookups.get(this.metadata.key)
    return this.rawOriginalValue() === null
  }
  get key() {
    return this.metadata.key as keyof entityType
  }
  get repo() {
    return this.helper?.repository as Repository<entityType>
  }
  async load(): Promise<valueType> {
    let lu = this.rowBase.lookups.get(this.metadata.key)
    let rel = getRelationFieldInfo(this.metadata)
    if (rel && this.helper) {
      if (rel.type === 'toMany') {
        return (this.container[this.metadata.key] = await (
          this.repo.relations(this.container)[this.key] as Repository<valueType>
        ).find()) as any
      } else {
        let val = await this.repo
          .relations(this.container)
          [this.metadata.key].findOne()
        if (val) this.container[this.metadata.key] = val
        else return null! //TODO: check if this (!) is correct
      }
    } else if (lu) {
      if (this.valueChanged()) {
        await lu.waitLoadOf(this.rawOriginalValue())
      }
      return await lu.waitLoad()
    }
    return this.value
  }
  target?: ClassType<any>

  reportObserved() {
    this._subscribers?.reportObserved()
    this.rowBase._subscribers?.reportObserved()
  }
  reportChanged() {
    this._subscribers?.reportChanged()
    this.rowBase._subscribers?.reportChanged()
  }

  get error(): string | undefined {
    this.reportObserved()
    if (!this.rowBase.errors) return undefined
    return this.rowBase.errors[this.metadata.key]
  }
  set error(error: string | undefined) {
    if (!this.rowBase.errors) this.rowBase.errors = {}
    this.rowBase.errors![this.metadata.key] = error
    this.reportChanged()
  }
  get displayValue(): string {
    this.reportObserved()
    if (this.value != undefined) {
      if (this.settings.displayValue)
        return this.settings.displayValue(this.container, this.value)
      else if (this.metadata.valueConverter.displayValue)
        return this.metadata.valueConverter.displayValue(this.value)
      else return this.value.toString()
    }
    return ''
  }
  get value() {
    return this.container[this.metadata.key]
  }
  set value(value: any) {
    this.container[this.metadata.key] = value
  }
  get originalValue(): any {
    this.reportObserved()
    let lu = this.rowBase.lookups.get(this.metadata.key)
    if (lu) return lu.get(this.rawOriginalValue())
    return this.rowBase.originalValues[this.metadata.key]
  }
  private rawOriginalValue(): any {
    return this.rowBase.originalValues[this.metadata.key]
  }
  setId(id: string | number) {
    this.value = id
  }
  getId() {
    let lu = this.rowBase.lookups.get(this.metadata.key)
    if (lu) return lu.id != undefined ? lu.id : null
    return this.value
  }

  get inputValue(): string {
    this.reportObserved()
    let lu = this.rowBase.lookups.get(this.metadata.key)
    if (lu) return lu.id != undefined ? lu.id.toString() : null!
    return this.metadata.valueConverter.toInput(
      this.value,
      this.settings.inputType,
    )
  }
  set inputValue(val: string) {
    let lu = this.rowBase.lookups.get(this.metadata.key)
    if (lu) {
      lu.setId(val)
    } else
      this.value = this.metadata.valueConverter.fromInput(
        val,
        this.settings.inputType,
      )
  }
  valueChanged(): boolean {
    this.reportObserved()
    let val = this.value
    let lu = this.rowBase.lookups.get(this.metadata.key)
    if (lu) {
      val = lu.id
    }
    return (
      JSON.stringify(
        this.metadata.valueConverter.toJson(
          this.rowBase.originalValues[this.metadata.key],
        ),
      ) != JSON.stringify(this.metadata.valueConverter.toJson(val))
    )
  }
  entityRef: EntityRef<entityType>

  async __performValidation() {
    try {
      const processValidation = (result: any) => {
        if (result !== true && result !== undefined && !this.error) {
          if (typeof result === 'string' && result.length > 0)
            this.error = result
          else this.error = 'invalid value'
        }
      }
      if (this.settings.validate) {
        let self = this
        let event: ValidateFieldEvent<any> = {
          entityRef: this.entityRef,
          get error() {
            return self.error
          },
          set error(value) {
            self.error = value
          },
          isNew: this.entityRef?.isNew() ?? false,
          load: () => self.load(),
          metadata: self.metadata,
          originalValue: self.originalValue,
          value: self.value,
          valueChanged: () => self.valueChanged(),
          originalValueIsNull: () => self.originalValueIsNull(),
          valueIsNull: () => self.valueIsNull(),
          isBackend: () => !self.rowBase?.remult?.dataProvider?.isProxy,
        }

        if (Array.isArray(this.settings.validate)) {
          for (const v of this.settings.validate) {
            processValidation(await v(this.container, event))
          }
        } else if (typeof this.settings.validate === 'function')
          processValidation(await this.settings.validate(this.container, event))
      }
    } catch (error: any) {
      if (typeof error === 'string') this.error = error
      else this.error = error?.message
    }
  }
  async validate() {
    await this.__performValidation()
    return !!!this.error
  }
}
let tempLabelTransformer: (typeof remultStatic)['labelTransformer'] = {
  transformLabel: (
    remult: Remult,
    key: string,
    label: string,
    entityMetaData: EntityMetadata<any>,
  ) => label,
  set transformCaption(
    val: (
      remult: Remult,
      key: string,
      caption: string,
      entityMetaData: EntityMetadata<any>,
    ) => string,
  ) {
    this.transformLabel = val
  },
}
export const fieldOptionsEnricher: {
  enrichFieldOptions: (options: FieldOptions) => void
} = remultStatic.fieldOptionsEnricher || {
  enrichFieldOptions: (options: FieldOptions) => options,
}

export const LabelTransformer: {
  /**
   * Transforms the label of a column based on custom rules or criteria.
   *
   * This method can be assigned an arrow function that dynamically alters the
   * label of a column. It is particularly useful for internationalization,
   * applying specific labeling conventions, or any other custom label transformation
   * logic that your application requires.
   *
   * @param {Remult} remult - The Remult context, providing access to various framework features.
   * @param {string} key - The key (name) of the field whose label is being transformed.
   * @param {string} label - The original label of the field.
   * @param {EntityMetadata<any>} entityMetaData - Metadata of the entity that the field belongs to.
   * @returns {string} The transformed label for the field. If no transformation is applied,
   *                   the original label is returned.
   *
   * @example
   * // Example of translating a field label to French
   * LabelTransformer.transformLabel = (
   *   remult, key, label, entityMetaData
   * ) => {
   *   if (key === 'firstName') {
   *     return 'Prénom'; // French translation for 'firstName'
   *   }
   *   return label;
   * };
   *
   * // Usage
   * const firstNameLabel = repo(Person).fields.firstName.label; // Returns 'Prénom'
   */
  transformLabel: (
    remult: Remult,
    key: string,
    label: string,
    entityMetaData: EntityMetadata<any>,
  ) => string
  /**
   * @deprecated use LabelTransformer.transformLabel instead
   */
  transformCaption: (
    remult: Remult,
    key: string,
    label: string,
    entityMetaData: EntityMetadata<any>,
  ) => string
} =
  remultStatic.labelTransformer ||
  (remultStatic.labelTransformer = tempLabelTransformer)
const batchRefChanges = (changes: () => void) =>
  Remult.batchRefChanges ? Remult.batchRefChanges(changes) : changes()

export function buildLabel(
  label: string | ((remult: Remult) => string) | undefined,
  key: string,
  remult: Remult,
  metaData: EntityMetadata<any>,
): string {
  let result: string | undefined = undefined
  if (typeof label === 'function') {
    if (remult) result = label(remult)
  } else if (label) result = label

  result = LabelTransformer.transformLabel(remult, key, result ?? '', metaData)
  if (result) return result
  if (key) return makeTitle(key)
  return ''
}

/** Migrations give the column a default value (`''`, `0`, `false`), so it is `not null`. */
function hasColumnDefault({
  valueType,
  valueConverter,
}: FieldOptions<unknown, unknown>): boolean {
  if (valueType === Number || valueType === Boolean) return true
  if (valueType === Date) return false
  // A relation id is an integer or a string, and its fieldTypeInDb would load the related entity.
  if (getEntitySettings(valueType, false)) return true
  const type = valueConverter?.fieldTypeInDb
  // None is a string column, default ''. `dbid` is a Mongo ObjectId marker, not a column type.
  return !type || type === 'dbid' || type === 'integer'
}

export class columnDefsImpl implements FieldMetadata {
  constructor(
    private settings: FieldOptions<unknown, unknown>,
    private entityDefs: EntityFullInfo<any>,
    private remult: Remult,
  ) {
    this.options = this.settings
    this.target = this.settings.target!
    this._converter = this.settings.valueConverter ?? {}
    this.valueConverter = new Proxy(this._converter, {
      get: (target: any, prop) => {
        let result = target[prop]
        if (typeof result === 'function') {
          return (...args: any[]) => {
            try {
              return target[prop](...args)
            } catch (err: any) {
              throw this._converterError(prop, args?.[0], err)
            }
          }
        }
        return result
      },
    }) as Required<ValueConverter<any>>
    this.allowNull = this.settings.allowNull ?? !hasColumnDefault(settings)
    this.valueType = this.settings.valueType
    this.key = this.settings.key!
    this.inputType = this.settings.inputType!
    if (settings.serverExpression) this.isServerExpression = true
    if (typeof this.settings.allowApiUpdate === 'boolean')
      this.readonly = this.settings.allowApiUpdate
    if (!this.inputType) this.inputType = this.valueConverter.inputType
    this.dbName = settings.dbName!
    if (this.dbName == undefined) this.dbName = settings.key!
    this.label = buildLabel(
      settings.label ?? settings.caption,
      settings.key!,
      remult,
      entityDefs,
    )
  }
  private _converter: any
  private _converterError(prop: PropertyKey, val: any, err: any) {
    const error = `${String(prop)} failed for value ${val}. Error: ${
      typeof err === 'string' ? err : err.message
    }`
    return new EntityError({
      message: this.label + ': ' + error,
      modelState: {
        [this.key]: error,
      },
    })
  }
  // What a row keeps as the original of a value: fromJson(JSON.parse(JSON.stringify(toJson(val)))).
  // Skips the round trip where a built in converter is known to give the value back, and the proxy elsewhere.
  /*@internal*/
  _copiesPrimitivesAsIs() {
    const { toJson, fromJson } = this._converter
    const b = ValueConverters
    return (
      (toJson === b.String.toJson && fromJson === b.String.fromJson) ||
      (toJson === b.Boolean.toJson && fromJson === b.Boolean.fromJson) ||
      (fromJson === b.Number.fromJson &&
        (toJson === b.Number.toJson || toJson === b.Integer.toJson))
    )
  }
  /*@internal*/
  _copyValue(val: any) {
    const c = this._converter
    const toJson = c.toJson
    const fromJson = c.fromJson
    const b = ValueConverters
    switch (typeof val) {
      case 'string':
        if (toJson === b.String.toJson && fromJson === b.String.fromJson)
          return val
        break
      case 'boolean':
        if (toJson === b.Boolean.toJson && fromJson === b.Boolean.fromJson)
          return val
        break
      case 'number':
        if (
          fromJson === b.Number.fromJson &&
          (toJson === b.Number.toJson
            ? Number.isFinite(val)
            : toJson === b.Integer.toJson && Number.isInteger(val))
        )
          return val + 0
        break
      case 'object':
        if (
          val instanceof Date &&
          toJson === b.Date.toJson &&
          fromJson === b.Date.fromJson &&
          !isNaN(val.getTime())
        )
          return new Date(val.getTime())
    }
    if (typeof toJson !== 'function' || typeof fromJson !== 'function') {
      val = this.valueConverter.toJson(val)
      if (val !== undefined && val !== null)
        val = this.valueConverter.fromJson(jsonCopy(val))
      return val
    }
    let json: any
    try {
      json = c.toJson(val)
    } catch (err: any) {
      throw this._converterError('toJson', val, err)
    }
    if (json === undefined || json === null) return json
    json = jsonCopy(json)
    try {
      return c.fromJson(json)
    } catch (err: any) {
      throw this._converterError('fromJson', json, err)
    }
  }
  apiUpdateAllowed(item?: any): boolean {
    if (this.options.allowApiUpdate === undefined) return true
    return this.remult.isAllowedForInstance(item, this.options.allowApiUpdate)
  }

  displayValue(item: any): string {
    return this.entityDefs
      .getEntityMetadataWithoutBreakingTheEntity(item)
      .fields.find(this.key)?.displayValue
  }
  includedInApi(item?: any): boolean {
    if (this.options.includeInApi === undefined) return true
    return this.remult.isAllowedForInstance(item, this.options.includeInApi)
  }

  toInput(value: any, inputType?: string): string {
    return this.valueConverter.toInput(value, inputType)
  }
  fromInput(inputValue: string, inputType?: string): any {
    return this.valueConverter.fromInput(inputValue, inputType)
  }

  async getDbName() {
    return fieldDbName(this, this.entityDefs)
  }
  options: FieldOptions<unknown, unknown>
  target: ClassType<any>
  readonly = false

  valueConverter: Required<ValueConverter<any>>
  allowNull: boolean

  label: string
  get caption() {
    return this.label
  }
  dbName: string

  inputType: string
  key: string
  get dbReadOnly() {
    return Boolean(this.settings.dbReadOnly)
  }
  isServerExpression = false
  valueType: any
}
class EntityFullInfo<T> implements EntityMetadata<T> {
  options: EntityOptions<unknown>
  fieldsMetadata: FieldMetadata[] = []

  constructor(
    columnsInfo: FieldOptions<unknown, unknown>[],
    public entityInfo: EntityOptions<T>,
    private remult: Remult,
    public readonly entityType: ClassType<T>,
    public readonly key: string,
  ) {
    this.options = entityInfo as any
    if (this.options.allowApiCrud !== undefined) {
      let crud: AllowedForInstance<T>
      if (typeof this.options.allowApiCrud === 'function')
        crud = (_, remult) => (this.options.allowApiCrud as Function)(remult)
      else crud = this.options.allowApiCrud as AllowedForInstance<T>
      if (this.options.allowApiDelete === undefined)
        this.entityInfo.allowApiDelete = crud
      if (this.options.allowApiInsert === undefined)
        this.entityInfo.allowApiInsert = crud
      if (this.options.allowApiUpdate === undefined)
        this.entityInfo.allowApiUpdate = crud
      if (this.options.allowApiRead === undefined)
        this.options.allowApiRead = this.options.allowApiCrud
    }
    if (this.options.allowApiRead === undefined)
      this.options.allowApiRead = true
    if (!this.key) this.key = entityType.name
    if (!entityInfo.dbName) entityInfo.dbName = this.key
    this.dbName = entityInfo.dbName
    let r: any = {
      find: (c: FieldMetadata<any> | string) =>
        r[typeof c === 'string' ? c : c.key],
      [Symbol.iterator]: () => this.fieldsMetadata[Symbol.iterator](),
      toArray: () => this.fieldsMetadata,
    }

    for (const x of columnsInfo) {
      this.fieldsMetadata.push(
        (r[x.key!] = new columnDefsImpl(x, this, remult)),
      )
    }

    this.fields = r as unknown as FieldsMetadata<T>

    this.label = buildLabel(
      entityInfo.label ?? entityInfo.caption,
      this.key,
      remult,
      this,
    )

    if (entityInfo.id) {
      let r =
        typeof entityInfo.id === 'string'
          ? this.fields.find(entityInfo.id)
          : Array.isArray(entityInfo.id)
            ? entityInfo.id.map((x: string) => this.fields.find(x))
            : typeof entityInfo.id === 'function'
              ? entityInfo.id(this.fields)
              : Object.keys(entityInfo.id).map((x) => this.fields.find(x))
      if (Array.isArray(r)) {
        if (r.length > 1) this.idMetadata.field = new CompoundIdField(...r)
        else if (r.length == 1) this.idMetadata.field = r[0]
      } else this.idMetadata.field = r
    }
    if (!this.idMetadata.field) {
      const idField = this.fields['id' as keyof FieldsMetadata<T>]
      if (idField) this.idMetadata.field = idField
      else this.idMetadata.field = [...this.fields][0]
    }
    // The database rejects NULL in a primary key.
    for (const f of this.idMetadata.fields)
      if (f) (f as columnDefsImpl).allowNull = f.options.allowNull ?? false
  }
  apiUpdateAllowed(item: T) {
    if (this.options.allowApiUpdate === undefined) return false
    return !item
      ? this.remult.isAllowedForInstance(undefined, this.options.allowApiUpdate)
      : this.getEntityMetadataWithoutBreakingTheEntity(item).apiUpdateAllowed
  }
  get apiReadAllowed() {
    if (this.options.allowApiRead === undefined) return true
    return this.remult.isAllowed(this.options.allowApiRead)
  }
  apiDeleteAllowed(item: T) {
    if (this.options.allowApiDelete === undefined) return false
    return !item
      ? this.remult.isAllowedForInstance(undefined, this.options.allowApiDelete)
      : this.getEntityMetadataWithoutBreakingTheEntity(item).apiDeleteAllowed
  }

  apiInsertAllowed(item: T) {
    if (this.options.allowApiInsert === undefined) return false
    return !item
      ? this.remult.isAllowedForInstance(undefined, this.options.allowApiInsert)
      : this.getEntityMetadataWithoutBreakingTheEntity(item).apiInsertAllowed
  }

  getEntityMetadataWithoutBreakingTheEntity(item: T) {
    let result = getEntityRef(item, false)
    if (result) return result
    return this.remult.repo(this.entityType).getEntityRef({ ...item })
  }
  getDbName(): Promise<string> {
    return entityDbName(this)
  }

  idMetadata: IdMetadata<T> = {
    getId: (item: any) => {
      if (item === undefined || item === null) return item
      const ref = getEntityRef(item, false)
      if (ref) return ref.getId()
      if (this.idMetadata.field instanceof CompoundIdField)
        return this.idMetadata.field.getId(item)
      else return item[this.idMetadata.field.key]
    },
    field: undefined!,
    get fields() {
      return this.field instanceof CompoundIdField
        ? this.field.fields
        : [this.field]
    },
    createIdInFilter: (items: T[]): EntityFilter<T> => {
      if (items.length > 0)
        return {
          $or: items.map((x) =>
            this.idMetadata.getIdFilter(getEntityRef(x).getId()),
          ),
        } as EntityFilter<T>
      else
        return {
          [this.fields.toArray()[0].key]: [],
        } as EntityFilter<T>
    },
    isIdField: (col: FieldMetadata<any>): boolean => {
      return col.key == this.idMetadata.field.key
    },
    getIdFilter: (...ids: any[]): EntityFilter<any> => {
      if (this.idMetadata.field instanceof CompoundIdField) {
        let field = this.idMetadata.field
        if (ids.length == 1) {
          return field.isEqualTo(ids[0])
        } else
          return {
            $or: ids.map((x) => field.isEqualTo(x)),
          }
      }
      if (ids.length == 1)
        return {
          [this.idMetadata.field.key]: ids[0],
        }
      else
        return {
          [this.idMetadata.field.key]: ids,
        }
    },
  }

  fields: FieldsMetadata<T>

  dbName: string
  label: string
  get caption() {
    return this.label
  }
}

export function FieldType<valueType = unknown>(
  ...options: (
    | FieldOptions<any, valueType>
    | ((options: FieldOptions<any, valueType>, remult: Remult) => void)
  )[]
) {
  return (target: any, context?: any) => {
    if (!options) {
      options = []
    }
    options.splice(0, 0, { valueType: target })

    target[storableMember] = options
    return target
  }
}

export function isAutoIncrement(f: FieldMetadata) {
  return f.options?.valueConverter?.fieldTypeInDb === 'autoincrement'
}

export function ValueListFieldType<
  valueType extends ValueListItem = ValueListItem,
>(
  ...options: (
    | ValueListFieldOptions<any, valueType>
    | ((options: FieldOptions<any, valueType>, remult: Remult) => void)
  )[]
) {
  return (type: ClassType<valueType>, context?: any) => {
    FieldType<valueType>(
      (o) => {
        ;((o.valueConverter = ValueListInfo.get(type)),
          (o.displayValue = (item, val) => val?.label ?? val?.caption))
        o.validate = (entity, ref) => {
          const values = ValueListInfo.get(type).getValues()
          if (ref.value && !values.find((v) => v === ref.value)) {
            ref.value = values.find((v) => v.id === ref.value.id) || ref.value
          }
          // A value already stored is a fact. Only a new row or a new value has to be in the list.
          if (!ref.isNew && !ref.valueChanged()) return
          return Validators.in(values)(entity, ref)
        }
      },
      ...options,
    )(type)
  }
}
export interface ValueListFieldOptions<entityType, valueType>
  extends FieldOptions<entityType, valueType> {
  getValues?: () => valueType[]
  /** Value used when a stored id is not in the list. A value, or `(id) => value`. Only `null` and `undefined` stay `undefined`; a blank `''` uses this, which is the usual legacy column. A declared id of `''` is unaffected. @default undefined */
  unknownIdValue?: valueType | ((id: any) => valueType | undefined)
}
export class ValueListInfo<T extends ValueListItem>
  implements ValueConverter<T>
{
  static get<T extends ValueListItem>(type: ClassType<T>): ValueListInfo<T> {
    let r = typeCache.get(type)
    if (!r) {
      r = new ValueListInfo(type)
      typeCache.set(type, r)
    }
    return r
  }
  private byIdMap = new Map<any, T>()
  private values: T[] = []
  isNumeric = false
  private unknownIdValue?: T | ((id: any) => T | undefined)
  private constructor(private valueListType: any) {
    for (let member in this.valueListType) {
      let s = this.valueListType[member] as T
      if (s instanceof this.valueListType) {
        if (s.id === undefined) s.id = member
        if (typeof s.id === 'number') this.isNumeric = true
        setLabelAndCaption<T>(s, member)
        this.byIdMap.set(s.id, s)
        this.values.push(s)
      }
    }
    if (this.isNumeric) {
      this.fieldTypeInDb = 'integer'
    }
    var options = this.valueListType[storableMember] as ValueListFieldOptions<
      any,
      any
    >[]

    if (options) {
      for (const op of options) {
        if (!op || typeof op === 'function') continue
        if (op.getValues) {
          this.values.splice(0, this.values.length, ...op.getValues())
          this.byIdMap.clear()
          this.values.forEach((s) => {
            setLabelAndCaption<T>(s, '')
            this.byIdMap.set(s.id, s)
          })
        }
        if ('unknownIdValue' in op) this.unknownIdValue = op.unknownIdValue
      }
      if (this.values.find((s) => s.id === undefined))
        throw new Error(
          `ValueType ${this.valueListType} has values without an id`,
        )
    } else
      throw new Error(
        `ValueType not yet initialized, did you forget to call @ValueListFieldType on ` +
          valueListType,
      )
  }

  getValues() {
    return this.values
  }
  /** Declared id only. Pass `useUnknownIdValue` to also apply `unknownIdValue` (`null` and `undefined` still return `undefined`). */
  byId(key: any, useUnknownIdValue = false): T | undefined {
    const lookupKey = this.isNumeric ? +key : key
    const known = this.byIdMap.get(lookupKey)
    if (known !== undefined || !useUnknownIdValue) return known
    if (key == null) return undefined
    const fallback = this.unknownIdValue
    if (typeof fallback !== 'function') return fallback
    return fallback(lookupKey)
  }
  fromJson(val: any): T {
    return this.byId(val, true)!
  }
  toJson(val: T) {
    if (!val) return undefined
    return val.id
  }
  fromDb(val: any): T {
    return this.fromJson(val)
  }
  toDb(val: T) {
    return this.toJson(val)
  }
  toInput(val: T, inputType?: string): string {
    return this.toJson(val)
  }
  fromInput(val: string, inputType?: string): T {
    return this.fromJson(val)
  }
  displayValue?(val: T): string {
    if (!val) return ''
    return val.caption
  }
  fieldTypeInDb?: string
  inputType?: string
}
const typeCache = new Map<any, ValueListInfo<any>>()
function setLabelAndCaption<T extends ValueListItem>(s: T, member: string) {
  let label = s.label ?? s.caption
  if (label === undefined)
    label = makeTitle(s.id !== undefined ? s.id.toString() : member)
  if (s.label === undefined) s.label = label
  if (s.caption === undefined) s.caption = label
}

export function getValueList<T>(field: FieldRef<T>): T[]
export function getValueList<T>(field: FieldMetadata<T>): T[]
export function getValueList<T>(type: ClassType<T>): T[]
export function getValueList<T>(
  type: ClassType<T> | FieldMetadata<T> | FieldRef<T>,
): T[] | undefined {
  let meta = (type as FieldRef<T>)?.metadata
  if (!meta && isOfType<FieldMetadata<T>>(type, 'options')) meta = type

  type = meta?.valueType || type
  if (type) {
    var options = (type as any)[storableMember] as ValueListFieldOptions<
      any,
      any
    >[]
    if (options) return ValueListInfo.get(type as any).getValues() as any
  }
  let optionalValues = (meta?.options as any)[fieldOptionalValuesFunctionKey]
  if (optionalValues) return optionalValues()
  return undefined
}

export const storableMember = Symbol.for('storableMember')
export const fieldOptionalValuesFunctionKey = Symbol.for('fieldOptionalValues')
export function buildOptions<entityType = unknown, valueType = unknown>(
  options: (
    | FieldOptions<entityType, valueType>
    | ((options: FieldOptions<entityType, valueType>, remult: Remult) => void)
  )[],
  remult: Remult,
) {
  let r = {} as FieldOptions<entityType, valueType>
  for (const o of options) {
    if (o) {
      if (typeof o === 'function') o(r, remult)
      else {
        const { validate, ...otherOptions } = o
        r.validate = addValidator(r.validate as any, validate as any)
        Object.assign(r, otherOptions)
      }
    }
  }
  fieldOptionsEnricher.enrichFieldOptions?.(r as any)
  return r
}

export function decorateColumnSettings<valueType>(
  settings: FieldOptions<unknown, valueType>,
  remult: Remult,
) {
  if (settings.valueType) {
    let settingsOnTypeLevel = settings.valueType[storableMember]
    if (settingsOnTypeLevel) {
      settings = buildOptions([...settingsOnTypeLevel, settings], remult)
    }
  }

  if (settings.valueType == String) {
    let x = settings as unknown as FieldOptions<any, String>
    if (!settings.valueConverter) x.valueConverter = ValueConverters.String
  }

  if (settings.valueType == Number) {
    let x = settings as unknown as FieldOptions<any, Number>
    if (!settings.valueConverter) x.valueConverter = ValueConverters.Number
  }
  if (settings.valueType == Date) {
    let x = settings as unknown as FieldOptions<any, Date>
    if (!settings.valueConverter) {
      x.valueConverter = ValueConverters.Date
    }
  }

  if (settings.valueType == Boolean) {
    let x = settings as unknown as FieldOptions<any, Boolean>
    if (!x.valueConverter) x.valueConverter = ValueConverters.Boolean
  }
  if (!settings.valueConverter) {
    let ei = getEntitySettings(settings.valueType, false)
    if (ei) {
      let isIdNumeric: Boolean | undefined = undefined
      settings.valueConverter = {
        toDb: (x) => x,
        fromDb: (x) => x,
      }
      settings.valueConverter = new Proxy(settings.valueConverter, {
        get(target: any, property) {
          if (target[property] === undefined) {
            if (isIdNumeric === undefined) {
              if (property === 'inputType') return ''
              isIdNumeric =
                remult.repo(settings.valueType).metadata.idMetadata.field
                  .valueType === Number

              for (const key of [
                'fieldTypeInDb',
                'toJson',
                'fromJson',
                'toDb',
                'fromDb',
              ] as (keyof ValueConverter<any>)[]) {
                //@ts-ignore
                target[key] = isIdNumeric
                  ? ValueConverters.Integer[key]
                  : ValueConverters.String[key]
              }
            }
          }
          return target[property]
        },
        set(target, property, value, receiver) {
          target[property] = value
          return true
        },
      })
    } else settings.valueConverter = ValueConverters.Default
    return settings
  }
  if (!settings.valueConverter.toJson) {
    settings.valueConverter.toJson = (x) => x
  }
  if (!settings.valueConverter.fromJson) {
    settings.valueConverter.fromJson = (x) => x
  }
  const fromJson = settings.valueConverter.fromJson
  const toJson = settings.valueConverter.toJson
  if (!settings.valueConverter.toDb) {
    settings.valueConverter.toDb = (x) => toJson(x)
  }
  if (!settings.valueConverter.fromDb) {
    settings.valueConverter.fromDb = (x) => fromJson(x)
  }
  if (!settings.valueConverter.toInput) {
    settings.valueConverter.toInput = (x) => toJson(x)
  }
  if (!settings.valueConverter.fromInput) {
    settings.valueConverter.fromInput = (x) => fromJson(x)
  }

  return settings
}

export class EntityBase {
  get _() {
    return getEntityRef(this) as unknown as EntityRefForEntityBase<this>
  }
  save(options?: InsertOrUpdateOptions) {
    return getEntityRef(this).save(options)
  }
  assign(values: Partial<Omit<this, keyof EntityBase>>) {
    assign(this, values)
    return this
  }
  delete() {
    return this._.delete()
  }
  isNew() {
    return this._.isNew()
  }
  get $() {
    return this._.fields
  }
}
export class ControllerBase {
  protected remult: Remult
  constructor(remult?: Remult) {
    this.remult = remult || defaultRemult
  }
  assign(values: Partial<Omit<this, keyof EntityBase>>) {
    assign(this, values)
    return this
  }
  get $() {
    return getFields(
      this,
      this.remult,
    ) as unknown as FieldsRefForEntityBase<this>
  }
  get _() {
    return getControllerRef(
      this,
      this.remult,
    ) as unknown as ControllerRefForControllerBase<this>
  }
}

class cacheEntityInfo<entityType> {
  value?: entityType = {} as entityType
  promise?: Promise<entityType | undefined>
}
export function getEntityMetadata<entityType = unknown>(
  entity: EntityMetadataOverloads<entityType>,
): EntityMetadata<entityType> {
  if ((entity as Repository<entityType>).metadata)
    return (entity as Repository<entityType>).metadata
  const settings = getEntitySettings(entity as ClassType<entityType>, false)
  if (settings) {
    return defaultRemult.repo(entity as ClassType<entityType>).metadata
  }
  return entity as EntityMetadata<entityType>
}
export function getRepository<entityType>(
  entity: RepositoryOverloads<entityType>,
): Repository<entityType> {
  const settings = getEntitySettings(entity as ClassType<entityType>, false)
  if (settings) {
    return defaultRemult.repo(entity as ClassType<entityType>)
  }
  return entity as Repository<entityType>
}
export type EntityMetadataOverloads<entityType = unknown> =
  | Repository<entityType>
  | EntityMetadata<entityType>
  | ClassType<entityType>
export type RepositoryOverloads<entityType> =
  | Repository<entityType>
  | ClassType<entityType>

async function promiseAll<T, Y>(
  array: T[],
  mapToPromise: (val: T, index: number) => Promise<Y>,
) {
  const result: Y[] = []
  for (let index = 0; index < array.length; index++) {
    const element = array[index]
    result.push(await mapToPromise(element, index))
  }
  return result
}
