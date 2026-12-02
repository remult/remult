import type { FieldUIInfo } from '../../../../core/server/remult-admin'

export type ColumnRules = { hideIds: boolean; hideRelationKeys: boolean }

/** The raw key a relation column already shows by caption. */
export function isRelationKey(f: FieldUIInfo, fields: FieldUIInfo[]): boolean {
  return (
    !f.relationToOne &&
    fields.some(
      (x) => x !== f && x.relationToOne && x.valFieldKey === f.key,
    )
  )
}

export function isHiddenByDefault(
  f: FieldUIInfo,
  fields: FieldUIInfo[],
  ids: Record<string, true>,
  rules: ColumnRules,
): boolean {
  return (
    (rules.hideIds && !!ids[f.key]) ||
    (rules.hideRelationKeys && isRelationKey(f, fields))
  )
}

/** `override`: per entity choices by field key, over the global rules. */
export function visibleFields(
  fields: FieldUIInfo[],
  ids: Record<string, true>,
  rules: ColumnRules,
  override: Record<string, boolean> = {},
): FieldUIInfo[] {
  return fields.filter(
    (f) => override[f.key] ?? !isHiddenByDefault(f, fields, ids, rules),
  )
}
