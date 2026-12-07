import type { FieldUIInfo } from '../../../../core/server/remult-admin'

/** How a value list column is written. */
export type CsvValueList = 'label' | 'id' | 'both'

export type CsvPart = 'value' | 'id' | 'label'

export type CsvColumn = { header: string; field: FieldUIInfo; part: CsvPart }

const REGEX_NEEDS_QUOTES = /[",\r\n]/
const REGEX_QUOTE = /"/g

const isList = (f: FieldUIInfo) => f.values.length > 0 && !f.relationToOne

export function csvColumns(
  fields: FieldUIInfo[],
  mode: CsvValueList,
  label: (f: FieldUIInfo) => string,
): CsvColumn[] {
  return fields.flatMap((field): CsvColumn[] => {
    const header = label(field)
    if (!isList(field)) return [{ header, field, part: 'value' }]
    if (mode === 'both')
      return [
        { header: `${header} (id)`, field, part: 'id' },
        { header, field, part: 'label' },
      ]
    return [{ header, field, part: mode }]
  })
}

export function csvValue(
  f: FieldUIInfo,
  value: unknown,
  caption: unknown,
  part: CsvPart,
): string {
  if (value === undefined || value === null) return ''
  if (f.relationToOne)
    return caption === undefined || caption === null || caption === ''
      ? String(value)
      : String(caption)
  if (part === 'label')
    return f.values.find((v) => v.id === value)?.caption ?? String(value)
  if (value instanceof Date) return value.toISOString()
  if (f.type === 'json' || typeof value === 'object')
    return JSON.stringify(value)
  return String(value)
}

/** RFC 4180: CRLF rows, fields with a comma, quote or newline quoted. */
export function toCsv(rows: string[][]): string {
  return rows
    .map(
      (r) =>
        r
          .map((c) =>
            REGEX_NEEDS_QUOTES.test(c)
              ? `"${c.replace(REGEX_QUOTE, '""')}"`
              : c,
          )
          .join(',') + '\r\n',
    )
    .join('')
}
