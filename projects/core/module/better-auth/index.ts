import type { BetterAuthOptions } from 'better-auth'
import {
  createAdapterFactory,
  type AdapterFactory,
  type CleanedWhere,
  type DBAdapterDebugLogOption,
} from 'better-auth/adapters'
import type { ClassType } from '../../classType.js'
import type { DataProvider } from '../../src/data-interfaces.js'
import type { EntityFilter, Repository } from '../../src/remult3/remult3.js'
import { withRemult } from '../../src/context.js'
import { generateEntities, writeRolesFile } from './generate.js'

export interface RemultAdapterOptions {
  /** Entities written by `auth:generate` (better-auth CLI). `{}` until they exist. */
  authEntities: Record<string, ClassType<unknown>>
  /** Singular table names (`user`, `session`, ...). @default false */
  singular?: boolean
  /**
   * Data provider of your remult api. Without it the default one is used,
   * which may not be ready yet when better-auth starts before your api.
   */
  dataProvider?:
    | DataProvider
    | Promise<DataProvider>
    | (() => Promise<DataProvider | undefined>)
  /** @default false */
  debugLogs?: DBAdapterDebugLogOption
}

type Row = Record<string, unknown>

// typed on better-auth's operators: a new one fails the build until it's mapped
const OPERATORS: Record<
  Exclude<CleanedWhere['operator'], 'eq'>,
  `$${string}`
> = {
  ne: '$ne',
  lt: '$lt',
  lte: '$lte',
  gt: '$gt',
  gte: '$gte',
  in: '$in',
  not_in: '$nin',
  contains: '$contains',
  starts_with: '$startsWith',
  ends_with: '$endsWith',
}

/** @example betterAuth({ database: remultAdapter({ authEntities }) }) */
export function remultAdapter({
  authEntities,
  singular = false,
  dataProvider,
  debugLogs = false,
}: RemultAdapterOptions): AdapterFactory<BetterAuthOptions> {
  let repos: Promise<Map<string, Repository<Row>>> | undefined
  async function repo(model: string) {
    repos ??= withRemult(
      async (remult) =>
        new Map(
          Object.values(authEntities).map((entity) => {
            const r = remult.repo(entity) as Repository<Row>
            return [r.metadata.key, r]
          }),
        ),
      { dataProvider },
    ).catch((e) => {
      repos = undefined
      throw e
    })
    const r = (await repos).get(model)
    if (!r) throw new Error(`better-auth: "${model}" is not in authEntities`)
    return r
  }

  return createAdapterFactory({
    config: {
      adapterId: 'remult',
      adapterName: 'Remult Adapter',
      supportsNumericIds: true,
      supportsJSON: true,
      usePlural: !singular,
      debugLogs,
    },
    adapter: ({ options, getModelName, getDefaultModelName }) => ({
      async createSchema({ file = './auth-schema.ts', tables }) {
        await writeRolesFile(file)
        const code = generateEntities(tables, {
          serialId: options.advanced?.database?.generateId === 'serial',
          className: (model) => {
            const name = getDefaultModelName(model)
            return name[0].toUpperCase() + name.slice(1)
          },
          tableName: getModelName,
        })
        return { code, path: file, overwrite: true }
      },
      async create({ model, data }) {
        return plain(await (await repo(model)).insert(data as Row))
      },
      async findOne({ model, where }) {
        return plain(
          await (await repo(model)).findOne({ where: filter(where) }),
        )
      },
      async findMany({ model, where, sortBy, limit, offset = 0 }) {
        const r = await repo(model)
        const options = {
          where: filter(where),
          orderBy: sortBy && { [sortBy.field]: sortBy.direction },
        }
        // remult pages by limit: an offset off that grid over-fetches and slices
        const rows =
          limit && offset % limit === 0
            ? await r.find({ ...options, limit, page: offset / limit + 1 })
            : (
                await r.find({ ...options, limit: limit && offset + limit })
              ).slice(offset)
        return rows.map(plain)
      },
      async count({ model, where }) {
        return (await repo(model)).count(filter(where))
      },
      async update({ model, where, update }) {
        const r = await repo(model)
        const row = await r.findOne({ where: filter(where) })
        return plain(row && (await r.update(row, update as Row)))
      },
      async updateMany({ model, where, update }) {
        return (await repo(model)).updateMany({
          where: filter(where),
          set: update as Row,
        })
      },
      async delete({ model, where }) {
        await (await repo(model)).deleteMany({ where: filter(where) })
      },
      async deleteMany({ model, where }) {
        return (await repo(model)).deleteMany({ where: filter(where) })
      },
    }),
  })
}

// better-auth validates some results as plain records, not entity instances
function plain(row: Row | null | undefined): any {
  return row ? { ...row } : null
}

function filter(where: CleanedWhere[] = []): EntityFilter<Row> {
  const and: EntityFilter<Row>[] = []
  const or: EntityFilter<Row>[] = []
  for (const { field, operator = 'eq', value, connector } of where) {
    // a newer better-auth at runtime can still send an unmapped one
    if (operator !== 'eq' && !OPERATORS[operator])
      throw new Error(`better-auth: operator "${operator}" is not supported`)
    ;(connector === 'OR' ? or : and).push({
      [field]: operator === 'eq' ? value : { [OPERATORS[operator]]: value },
    })
  }
  return { $and: or.length ? [...and, { $or: or }] : and }
}
