import type { Remult } from './context.js'
import { doTransaction } from './context.js'
import { EntityError, type ErrorInfo } from './data-interfaces.js'
import {
  findOptionsToJson,
  liveQueryAction,
} from './data-providers/rest-data-provider.js'
import {
  Filter,
  buildFilterFromRequestParameters,
  customUrlToken,
} from './filter/filter-interfaces.js'
import { omitFilterField, walkFilter } from './filter/walk-filter.js'
import type { QueryData } from './live-query/SubscriptionServer.js'
import { getRelationFieldInfo } from './remult3/relationInfoMember.js'
import {
  GroupByCountMember,
  GroupByForApiKey,
  isGroupByOperator,
  type EntityFilter,
  type EntityMetadata,
  type FindOptions,
  type Repository,
} from './remult3/remult3.js'
import type { rowHelperImplementation } from './remult3/RepositoryImplementation.js'

import { ForbiddenError } from './server-action.js'

export class DataApi<T = unknown> {
  constructor(
    private repository: Repository<T>,
    private remult: Remult,
  ) {}
  async httpGet(
    res: DataApiResponse,
    req: DataApiRequest,
    serializeContext: () => Promise<any>,
  ) {
    try {
      const action = req?.get('__action')
      if (action?.startsWith(liveQueryAction))
        return this.liveQuery(
          res,
          req,
          undefined,
          serializeContext,
          action.substring(liveQueryAction.length),
        )
      switch (action) {
        case 'get':
        case 'count':
          return this.count(res, req, undefined)
        case 'groupBy':
          return res.success(await this.groupBy(req, undefined))
      }
      return this.getArray(res, req, undefined)
    } catch (err: any) {
      this.handleError(res, err)
    }
  }
  async httpPost(
    res: DataApiResponse,
    req: DataApiRequest,
    body: any,
    serializeContext: () => Promise<any>,
  ) {
    const action = req?.get('__action')
    function validateWhereInBody() {
      if (!body?.where) {
        throw {
          message: `POST with action ${action} must have a where clause in the body`,
          httpStatusCode: 400,
        } satisfies ErrorInfo
      }
    }
    try {
      if (action?.startsWith(liveQueryAction)) {
        validateWhereInBody()
        return this.liveQuery(
          res,
          req,
          body,
          serializeContext,
          action.substring(liveQueryAction.length),
        )
      }

      switch (action) {
        case 'get':
          validateWhereInBody()
          return this.getArray(res, req, body)
        case 'count':
          validateWhereInBody()
          return this.count(res, req, body)
        case 'groupBy':
          return res.success(await this.groupBy(req, body))
        case 'deleteMany':
          validateWhereInBody()
          return this.deleteMany(res, req, body)
        case 'updateMany':
          validateWhereInBody()
          return this.updateManyImplementation(res, req, body)
        case 'upsertMany':
          return this.upsertMany(res, req, body)
        case 'endLiveQuery':
          await this.remult.liveQueryStorage!.remove(body.id)
          res.success('ok')
          return
        case 'query':
          return this.query(res, req, body)
        default:
          return res.created(await this.post(body, req))
      }
    } catch (err: any) {
      this.handleError(res, err)
    }
  }
  async upsertMany(
    response: DataApiResponse,
    request: DataApiRequest,
    body: any,
  ) {
    // a matching row is returned as is
    if (!this.repository.metadata.apiReadAllowed) {
      response.forbidden()
      return
    }
    let result: any[] = []
    await doTransaction(this.remult, async () => {
      for (const item of body) {
        let where = await this.buildWhere(request, { where: item.where })
        Filter.throwErrorIfFilterIsEmpty(where, 'upsert')
        let r = await this.currentRepository().find({
          where,
          include: this.includeNone(),
        })
        if (r.length == 0) {
          result.push(
            await this.insertNoTransaction(
              { ...item.where, ...item.set },
              request,
            ),
          )
        } else {
          if (item.set !== undefined) {
            result.push(await this.actualUpdate(r[0], item.set, request))
          } else result.push(this.repository.getEntityRef(r[0]).toApiJson())
        }
      }
    })
    response.success(result)
  }

  async query(response: DataApiResponse, request: DataApiRequest, body: any) {
    if (!this.repository.metadata.apiReadAllowed) {
      response.forbidden()
      return
    }
    try {
      let { aggregate, ...rest } = body
      // Validate before starting either of the parallel reads.
      const orderBy = this.parseAggregateOrderBy(aggregate?.orderBy)
      // The aggregate summarizes the whole filtered set, so it must not inherit
      // the items query's paging/sorting/selection.
      const aggregateRequest: DataApiRequest = {
        get: (key: string) =>
          ['_limit', '_page', '_sort', '_order', '_select'].includes(key)
            ? undefined
            : request?.get(key),
      }
      let [{ r }, [aggregates]] = await Promise.all([
        this.getArrayImpl(request, rest),
        this.groupByImpl(
          aggregateRequest,
          { ...aggregate, where: body.where },
          orderBy,
        ),
      ])
      return response.success({
        items: r,
        aggregates,
      })
    } catch (err: any) {
      this.handleError(response, err)
    }
  }
  static defaultGetLimit = 0
  async get(response: DataApiResponse, id: any) {
    if (!this.repository.metadata.apiReadAllowed) {
      response.forbidden()
      return
    }
    await this.doOnId(response, id, async (row) =>
      response.success(this.repository.getEntityRef(row).toApiJson()),
    )
  }
  async count(response: DataApiResponse, request: DataApiRequest, body?: any) {
    if (!this.repository.metadata.apiReadAllowed) {
      response.forbidden()
      return
    }
    try {
      response.success({
        count: +(await this.repository.count(
          await this.buildWhere(request, body),
        )),
      })
    } catch (err: any) {
      this.handleError(response, err)
    }
  }
  async deleteMany(
    response: DataApiResponse,
    request: DataApiRequest,
    body?: any,
  ) {
    try {
      let deleted = 0
      let where = await this.prepareWhereForManyOperation(body, request)
      await doTransaction(this.remult, async () => {
        for await (const x of this.currentRepository().query({
          where,
          include: this.includeNone(),
          aggregate: undefined!,
        })) {
          await this.actualDelete(x)
          deleted++
        }
      })
      response.success({ deleted })
    } catch (err: any) {
      this.handleError(response, err)
    }
  }
  private async prepareWhereForManyOperation(
    body: any,
    request: DataApiRequest,
  ) {
    // 'all' skips the client filter, never the apiPrefilter or the apiPreprocessFilter
    if (body?.where === 'all')
      return await this.buildWhere(undefined!, undefined)
    const where = await this.buildWhere(request, body)
    Filter.throwErrorIfFilterIsEmpty(where, 'deleteMany')
    return where
  }

  async groupBy(request: DataApiRequest, body: any) {
    if (!this.repository.metadata.apiReadAllowed) {
      throw new ForbiddenError()
    }
    return this.groupByImpl(
      request,
      body,
      this.parseAggregateOrderBy(body?.orderBy),
    )
  }

  private parseAggregateOrderBy(items: any) {
    const orderBy: Record<string, any> = {}
    for (const { field, operation, isDescending } of items ?? []) {
      const direction = isDescending ? 'desc' : 'asc'
      if (operation === 'count') {
        orderBy[GroupByCountMember] = direction
        continue
      }
      if (operation !== undefined && !isGroupByOperator(operation))
        throw {
          message: 'Invalid aggregate sort operation',
          httpStatusCode: 400,
        } satisfies ErrorInfo
      if (!this.fieldIsInApi(field)) continue
      orderBy[field] =
        operation === undefined
          ? direction
          : { ...orderBy[field], [operation]: direction }
    }
    return orderBy
  }

  private async groupByImpl(
    request: DataApiRequest,
    body: any,
    orderBy: Record<string, any>,
  ) {
    const findOptions = await this.findOptionsFromRequest(request, body)
    const group = this.fieldsInApi(body?.groupBy)
    const min = this.fieldsInApi(body?.min)
    const max = this.fieldsInApi(body?.max)
    let result = await this.repository.groupBy({
      where: findOptions.where,
      limit: findOptions.limit,
      page: findOptions.page,
      //@ts-expect-error internal key
      [GroupByForApiKey]: true,
      group,
      sum: this.fieldsInApi(body?.sum),
      avg: this.fieldsInApi(body?.avg),
      min,
      max,
      distinctCount: this.fieldsInApi(body?.distinctCount),
      orderBy,
    })
    if (group)
      result.forEach((x) => {
        for (const f of group) {
          x[f] = this.repository.fields.find(f).valueConverter.toJson(x[f])
        }
      })
    const minMax = { min, max }
    for (const element of ['min', 'max'] as const) {
      if (minMax[element])
        result.forEach((x) => {
          for (const f of minMax[element]!) {
            x[f][element] = this.repository.fields
              .find(f)
              .valueConverter.toJson(x[f][element])
          }
        })
    }
    return result
  }

  async getArrayImpl(request: DataApiRequest, body: any) {
    let findOptions = await this.findOptionsFromRequest(request, body)

    const r = await this.repository.find(findOptions).then(async (r) => {
      return await Promise.all(
        r.map(async (y) => this.repository.getEntityRef(y).toApiJson()),
      )
    })
    return { r, findOptions }
  }

  private async findOptionsFromRequest(request: DataApiRequest, body: any) {
    let findOptions: FindOptions<T> = {
      load: () => [],
      include: this.includeNone(),
    }
    findOptions.where = await this.buildWhere(request, body)
    if (body?.args) findOptions.args = body.args

    if (request) {
      let sort = <string>request.get('_sort')
      if (sort != undefined) {
        let dir = request.get('_order')
        findOptions.orderBy = this.orderByFromApi(determineSort(sort, dir))
      }
      let limit = +request.get('_limit')
      if (!limit && DataApi.defaultGetLimit) limit = DataApi.defaultGetLimit
      findOptions.limit = limit
      findOptions.page = +request.get('_page')
      const select: string | undefined = request.get('_select')
      if (select) {
        findOptions.select = select
          .split(',')
          .reduce((acc: any, key: string) => {
            acc[key] = true
            return acc
          }, {} as any)
      }
    }
    if (this.remult.isAllowed(this.repository.metadata.options.apiRequireId)) {
      let hasId = false
      let w = await Filter.fromEntityFilter(
        this.repository.metadata,
        findOptions.where,
      )
      if (w) {
        w.__applyToConsumer({
          containsCaseInsensitive: () => {},
          notContainsCaseInsensitive: () => {},
          startsWithCaseInsensitive: () => {},
          endsWithCaseInsensitive: () => {},
          isDifferentFrom: () => {},
          isEqualTo: (col, val) => {
            if (this.repository.metadata.idMetadata.isIdField(col)) hasId = true
          },
          custom: () => {},
          databaseCustom: () => {},
          isGreaterOrEqualTo: () => {},
          isGreaterThan: () => {},
          isIn: (col) => {
            if (this.repository.metadata.idMetadata.isIdField(col)) hasId = true
          },
          isLessOrEqualTo: () => {},
          isLessThan: () => {},
          isNotNull: () => {},
          isNull: () => {},
          not: () => {},
          or: () => {},
        })
      }
      if (!hasId) {
        throw new ForbiddenError()
      }
    }
    return findOptions
  }

  private includeNone() {
    let include: any = {}

    for (const field of this.repository.metadata.fields) {
      if (getRelationFieldInfo(field)) {
        include[field.key] = false
      }
    }
    return include
  }

  async getArray(
    response: DataApiResponse,
    request: DataApiRequest,
    body?: any,
  ) {
    if (!this.repository.metadata.apiReadAllowed) {
      response.forbidden()
      return
    }
    try {
      const { r } = await this.getArrayImpl(request, body)

      response.success(r)
    } catch (err: any) {
      this.handleError(response, err)
    }
  }
  async liveQuery(
    response: DataApiResponse,
    request: DataApiRequest,
    body: any,
    serializeContext: () => Promise<any>,
    queryChannel: string,
  ) {
    if (!this.repository.metadata.apiReadAllowed) {
      response.forbidden()
      return
    }
    try {
      const r = await this.getArrayImpl(request, body)
      const data: QueryData = {
        requestJson: await serializeContext(),
        findOptionsJson: findOptionsToJson(
          r.findOptions,
          this.repository.metadata,
        ),
        lastIds: r.r.map((y) => this.repository.metadata.idMetadata.getId(y)),
        version: 0,
      }
      await this.remult.liveQueryStorage!.add({
        entityKey: this.repository.metadata.key,
        id: queryChannel,
        data,
      })
      response.success(r.r)
    } catch (err: any) {
      this.handleError(response, err)
    }
  }
  private async buildWhere(
    request: DataApiRequest,
    body: any,
  ): Promise<EntityFilter<any>> {
    var where: EntityFilter<any>[] = []
    if (this.repository.metadata.options.apiPrefilter) {
      if (typeof this.repository.metadata.options.apiPrefilter === 'function')
        where.push(await this.repository.metadata.options.apiPrefilter())
      else where.push(this.repository.metadata.options.apiPrefilter)
    }
    if (request) {
      let f = buildFilterFromRequestParameters(this.repository.metadata, {
        get: (key) => {
          let result = body?.where?.[key]
          if (result !== undefined) return result

          result = request.get(key)
          if (
            key.startsWith(customUrlToken) &&
            result &&
            typeof result === 'string'
          )
            return JSON.parse(result)
          return result
        },
      })
      f = this.omitFieldsHiddenFromApi(f)
      where.push(await this.preprocessFilter(f))
    } else if (this.repository.metadata.options.apiPreprocessFilter)
      where.push(await this.preprocessFilter({}))

    return { $and: where }
  }

  private async preprocessFilter(
    filter: EntityFilter<any>,
  ): Promise<EntityFilter<any>> {
    if (this.repository.metadata.options.apiPreprocessFilter) {
      return await this.repository.metadata.options.apiPreprocessFilter(
        filter,
        {
          metadata: this.repository.metadata,
          getFilterPreciseValues: async (filterToInspect?: EntityFilter<any>) =>
            Filter.getPreciseValues(
              this.repository.metadata,
              filterToInspect || filter,
            ),
        },
      )
    }
    return filter
  }

  // A hidden field is not on the api, same as a field that is not on the entity.
  private fieldIsInApi(key: string) {
    return this.repository.fields.find(key)?.includedInApi() === true
  }
  private fieldsInApi(keys: any): any[] | undefined {
    return (keys as string[] | undefined)?.filter((key) =>
      this.fieldIsInApi(key),
    )
  }

  // A dotted key orders through relations, and `._count` by a to-many's row count. Every hop has to be on the api, readable and free of an apiPrefilter, or the order would reveal rows the caller can't read, so a refused key is dropped like a hidden field.
  private orderByFromApi(sort: any): any {
    const result: any = {}
    for (const [key, order] of Object.entries<any>(sort)) {
      const keys = key.split('.')
      const count = keys.at(-1) === '_count' && keys.pop()
      const leaf = count ? undefined : keys.pop()
      let repo: Repository<any> | undefined = this.repository
      keys.forEach((relKey, i) => {
        const field = repo?.fields.find(relKey)
        const rel = field && getRelationFieldInfo(field)
        const next =
          rel &&
          (rel.type === 'toMany') === (count && i === keys.length - 1) &&
          this.remult.repo(rel.toEntity)
        repo =
          field?.includedInApi() &&
          next &&
          next.metadata.apiReadAllowed &&
          !next.metadata.options.apiPrefilter
            ? next
            : undefined
      })
      if (
        !repo ||
        (count && !keys.length) ||
        (leaf !== undefined && !repo.fields.find(leaf)?.includedInApi())
      )
        continue
      let target = result
      const path = count ? keys.slice(0, -1) : keys
      path.forEach((relKey) => (target = target[relKey] ??= {}))
      if (count)
        target[keys.at(-1)!] = {
          _count: typeof order === 'object' ? order.sort : order,
        }
      else target[leaf!] = order
    }
    return result
  }
  // Drop a field the api hides. Same as a field that is not on the entity:
  // refusing it would confirm the name exists.
  private omitFieldsHiddenFromApi(filterOrSort: any): any {
    const fields = this.repository.metadata.fields
    return walkFilter(filterOrSort, function (key, value) {
      if (
        !key.startsWith(customUrlToken) &&
        fields.find(key)?.includedInApi() === false
      )
        return omitFilterField
      return value
    })
  }
  private handleError(response: DataApiResponse, err: any) {
    if (err.isForbiddenError) response.forbidden(err.message)
    else response.error(err, this.repository.metadata)
  }

  private async doOnId(
    response: DataApiResponse,
    id: any,
    what: (row: T) => Promise<void>,
    transactional = false,
  ) {
    try {
      const { idMetadata } = this.repository.metadata
      var where: EntityFilter<any>[] = [idMetadata.getIdFilter(id)]
      if (this.repository.metadata.options.apiPrefilter) {
        if (typeof this.repository.metadata.options.apiPrefilter === 'function')
          where.push(await this.repository.metadata.options.apiPrefilter())
        else where.push(this.repository.metadata.options.apiPrefilter)
      }
      // its own copy, so the callback can't change the id condition
      if (this.repository.metadata.options.apiPreprocessFilter)
        where.push(await this.preprocessFilter(idMetadata.getIdFilter(id)))

      const run = async (repository: Repository<T>) =>
        await repository
          .find({
            where: { $and: where } as EntityFilter<any>,
            include: this.includeNone(),
          })
          .then(async (r) => {
            if (r.length == 0) response.notFound()
            else if (r.length > 1)
              response.error(
                {
                  message:
                    `id "${id}" is not unique for entity ` +
                    this.repository.metadata.key,
                },
                this.repository.metadata,
                400,
              )
            else await what(r[0])
          })
      // A proxy (RestDataProvider) can't open a transaction: the server it forwards to runs its own.
      if (transactional && !this.remult.dataProvider.isProxy)
        await doTransaction(this.remult, async () => {
          await run(this.currentRepository())
        })
      else await run(this.repository)
      return true
    } catch (err: any) {
      this.handleError(response, err)
      return false
    }
  }
  async updateManyThroughPutRequest(
    response: DataApiResponse,
    request: DataApiRequest,
    body: any,
  ) {
    const action = request?.get('__action')
    if (action == 'emptyId') {
      return this.put(response, request, '', body)
    }

    return this.updateManyImplementation(response, request, {
      where: undefined,
      set: body,
    })
  }
  async updateManyImplementation(
    response: DataApiResponse,
    request: DataApiRequest,
    body: { where?: any; set?: any },
  ) {
    try {
      let where = await this.prepareWhereForManyOperation(body, request)
      let updated = 0
      await doTransaction(this.remult, async () => {
        for await (const x of this.currentRepository().query({
          where,
          include: this.includeNone(),
          aggregate: undefined!,
        })) {
          await this.actualUpdate(x, body.set, request)
          updated++
        }
      })
      response.success({ updated })
    } catch (err: any) {
      this.handleError(response, err)
    }
  }

  async actualUpdate(
    row: any,
    body: any,
    req: DataApiRequest,
    doNotSelect?: boolean,
  ) {
    let ref = this.repository.getEntityRef(row) as rowHelperImplementation<T>
    // the stored row first: the body may rewrite the fields the rule reads
    if (!ref.apiUpdateAllowed) throw new ForbiddenError()
    await ref._updateEntityBasedOnApi(body)
    if (!ref.apiUpdateAllowed) {
      throw new ForbiddenError()
    }
    let options =
      req.get('_select') === 'none' || doNotSelect
        ? { select: 'none' as const }
        : undefined
    await ref.save(options)
    if (options?.select === 'none') return undefined
    return ref.toApiJson()
  }
  async put(
    response: DataApiResponse,
    req: DataApiRequest,
    id: any,
    body: any,
  ) {
    let updated: any
    let found = false
    const committed = await this.doOnId(
      response,
      id,
      async (row) => {
        updated = await this.actualUpdate(row, body, req)
        found = true
      },
      true,
    )
    if (committed && found) response.success(updated)
  }
  async actualDelete(row: any) {
    if (!this.repository.getEntityRef(row).apiDeleteAllowed) {
      throw new ForbiddenError()
    }
    await this.repository.getEntityRef(row).delete()
  }

  async delete(response: DataApiResponse, id: any) {
    let found = false
    const committed = await this.doOnId(
      response,
      id,
      async (row) => {
        await this.actualDelete(row)
        found = true
      },
      true,
    )
    if (committed && found) response.deleted()
  }

  async post(body: any, req: DataApiRequest) {
    // A proxy (RestDataProvider) can't open a transaction: the server it forwards to runs its own.
    if (!Array.isArray(body) && this.remult.dataProvider.isProxy)
      return await this.insertNoTransaction(body, req)
    let result: any
    await doTransaction(this.remult, async () => {
      result = await this.insertNoTransaction(body, req)
    })
    return result
  }
  private async insertNoTransaction(body: any, req: DataApiRequest) {
    let options =
      req.get('_select') === 'none' ? { select: 'none' as const } : undefined
    const repository = this.currentRepository()
    const create = async (what: any) => {
      let newr = repository.create()
      await (
        repository.getEntityRef(newr) as rowHelperImplementation<T>
      )._updateEntityBasedOnApi(what)
      if (!repository.getEntityRef(newr).apiInsertAllowed) {
        throw new ForbiddenError()
      }
      return newr
    }
    if (Array.isArray(body)) {
      const items: T[] = []
      for (const item of body) items.push(await create(item))
      const inserted = await repository.insert(items, options)
      if (options?.select === 'none') return items.map(() => undefined)
      return (inserted as T[]).map((row) =>
        repository.getEntityRef(row).toApiJson(),
      )
    }
    const newr = await create(body)
    await repository.getEntityRef(newr).save(options)
    if (options?.select === 'none') return undefined
    return repository.getEntityRef(newr).toApiJson()
  }
  // this.repository is bound to the provider outside doTransaction, so a row read or saved through it would skip the rollback.
  private currentRepository() {
    return this.remult.repo(this.repository.metadata.entityType)
  }
}

export interface DataApiResponse {
  success(data: any): void
  deleted(): void
  created(data: any): void
  notFound(): void
  error(
    data: ErrorInfo,
    entity: EntityMetadata | undefined,
    statusCode?: number | undefined,
  ): void
  forbidden(message?: string): void
  progress(progress: number): void
}

export interface DataApiRequest {
  get(key: string): any
}
export function determineSort(sortUrlParm: string, dirUrlParam: string) {
  let dirItems: string[] = []
  if (dirUrlParam) dirItems = dirUrlParam.split(',')
  let result: any = {}
  sortUrlParm.split(',').forEach((name, i) => {
    const dir = (dirItems[i] ?? '').toLowerCase().trim()
    const sort = dir.startsWith('d') ? 'desc' : 'asc'
    const nulls = dir.match(/ nulls (first|last)$/)?.[1]
    result[name.trim()] = nulls ? { sort, nulls } : sort
  })
  return result
}

export function serializeError(data: ErrorInfo) {
  if (data instanceof EntityError) {
    data = { message: data.message, modelState: data.modelState }
  } else if (data instanceof Error) {
    data = { message: data.message }
  }

  let x = JSON.parse(JSON.stringify(data))
  if (!x.message && !x.modelState) data = { message: data.message }
  if (typeof x === 'string') data = { message: x }

  return data
}
