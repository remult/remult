import type { CleanedWhere } from 'better-auth/adapters'
import { RemultBetterAuthError } from './error.js'

export function transformWhereClause(where: CleanedWhere[] = []) {
  const and: [string, unknown][] = []
  const or: [string, unknown][] = []

  for (const w of where) {
    ;(w.connector === 'OR' ? or : and).push(transformWhereOp(w))
  }

  if (or.length && and.length) {
    throw new RemultBetterAuthError(
      'Mixed AND/OR conditions in where clause from better-auth is not supported',
    )
  }

  if (or.length) {
    return { $or: or.map(([field, value]) => ({ [field]: value })) }
  }
  return Object.fromEntries(and)
}

function transformWhereOp({
  operator,
  value,
  field,
}: CleanedWhere): [string, unknown] {
  switch (operator) {
    case 'eq':
      return [field, value]
    case 'ne':
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte':
    case 'in':
    case 'contains':
      return [field, { [`$${operator}`]: value }]
    case 'not_in':
      return [field, { $nin: value }]
    case 'starts_with':
      return [field, { $startsWith: value }]
    case 'ends_with':
      return [field, { $endsWith: value }]
    default:
      throw new RemultBetterAuthError(
        `Unknown operator in where clause from better-auth: ${JSON.stringify({ operator, value, field })}`,
      )
  }
}
