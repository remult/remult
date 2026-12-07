import { describe, expect, it } from 'vitest'
import { field } from '../query/fixtures.js'
import { csvColumns, csvValue, toCsv } from './csv.js'

const status = field({
  key: 'status',
  caption: 'Status',
  values: [{ id: 'open', caption: 'Open' }],
})
const owner = field({
  key: 'owner',
  caption: 'Owner',
  valFieldKey: 'ownerId',
  relationToOne: {} as any,
})
const name = field({ key: 'name', caption: 'Name' })

describe('csvColumns', () => {
  it('value list label by default, one column', () => {
    expect(
      csvColumns([name, status], 'label', (f) => f.caption).map(
        (c) => c.header,
      ),
    ).toEqual(['Name', 'Status'])
  })
  it('value list both: id then label', () => {
    const cols = csvColumns([status], 'both', (f) => f.caption)
    expect(cols.map((c) => [c.header, c.part])).toEqual([
      ['Status (id)', 'id'],
      ['Status', 'label'],
    ])
  })
})

describe('csvValue', () => {
  it('value list part', () => {
    expect(csvValue(status, 'open', undefined, 'label')).toBe('Open')
    expect(csvValue(status, 'open', undefined, 'id')).toBe('open')
    expect(csvValue(status, 'gone', undefined, 'label')).toBe('gone')
  })
  it('relation shows caption, id when caption missing', () => {
    expect(csvValue(owner, 'u1', 'Ann', 'value')).toBe('Ann')
    expect(csvValue(owner, 'u1', undefined, 'value')).toBe('u1')
  })
  it('empty, boolean, json, date', () => {
    expect(csvValue(name, null, undefined, 'value')).toBe('')
    expect(csvValue(name, undefined, undefined, 'value')).toBe('')
    expect(
      csvValue(field({ key: 'b', type: 'boolean' }), false, undefined, 'value'),
    ).toBe('false')
    expect(
      csvValue(field({ key: 'j', type: 'json' }), { a: 1 }, undefined, 'value'),
    ).toBe('{"a":1}')
    expect(
      csvValue(
        field({ key: 'd', type: 'date', inputType: 'datetime-local' }),
        new Date('2026-01-02T03:04:05.000Z'),
        undefined,
        'value',
      ),
    ).toBe('2026-01-02T03:04:05.000Z')
  })
})

describe('toCsv', () => {
  it('quotes comma, quote and newline; CRLF rows', () => {
    expect(
      toCsv([
        ['a', 'b,c'],
        ['say "hi"', 'x\ny'],
      ]),
    ).toBe('a,"b,c"\r\n"say ""hi""","x\ny"\r\n')
  })
})
