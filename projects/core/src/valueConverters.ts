import { InputTypes } from '../inputTypes.js'
import type { FieldMetadata, ValueConverter } from './column-interfaces.js'
import type { JsonColumnStorage } from './sql-command.js'

const zeroDate = new Date('0000-01-01')

export class ValueConverters {
  static readonly Date: ValueConverter<Date> = {
    toJson: (val: Date) => {
      if (val === null) return null
      if (!val) return ''
      if (typeof val === 'string') val = new Date(val)
      if (val instanceof Date) {
        return val.toISOString()
      } else {
        throw new Error('Expected date but got ' + val)
      }
    },
    fromJson: (val: string) => {
      if (val === null) return null!
      if (val == undefined) return undefined!
      if (val == '') return undefined!
      if (val.startsWith('0000-00-00')) return undefined!
      return new Date(Date.parse(val))
    },
    toDb: (x) => x,
    fromDb: (val) => {
      if (typeof val === 'number') val = new Date(val)
      if (typeof val === 'string') val = new Date(val)
      if (val && !(val instanceof Date)) throw 'expected date but got ' + val
      return val
    },
    fromInput: (x) => ValueConverters.Date.fromJson!(x),
    toInput: (x) => ValueConverters.Date.toJson!(x),
    displayValue: (val) => {
      if (!val) return ''
      return val.toLocaleString()
    },
  }

  static readonly DateOnly: ValueConverter<Date> = {
    fromInput: (x) => ValueConverters.DateOnly.fromJson!(x),
    toInput: (x) => ValueConverters.DateOnly.toJson!(x),
    toJson: (val: Date) => {
      var d = val
      if (typeof d === 'string' || typeof d === 'number') d = new Date(d)
      if (d === undefined) return undefined
      if (!d || d == null) return null
      if (Number.isNaN(d.getTime())) throw new RangeError('Invalid time value')
      // A value parsed from a date-only string (or returned by a database)
      // sits exactly at UTC midnight; keep its UTC calendar date.
      if (
        d.getUTCHours() === 0 &&
        d.getUTCMinutes() === 0 &&
        d.getUTCSeconds() === 0 &&
        d.getUTCMilliseconds() === 0
      )
        return d.toISOString().substring(0, 10)
      // Otherwise use the local calendar date, matching `fromJson` (local
      // midnight) and `displayValue`. Taking the UTC date from
      // `toISOString` shifts such times (e.g. `new Date()` in the evening
      // or early morning) to the previous/next day depending on timezone.
      const pad = (n: number) => String(n).padStart(2, '0')
      return `${String(d.getFullYear()).padStart(4, '0')}-${pad(
        d.getMonth() + 1,
      )}-${pad(d.getDate())}`
    },
    fromJson: (value: string) => {
      if (!value || value == '' || value == '0000-00-00') return null!
      if (value == '0000-01-01') return zeroDate
      let d = new Date(Date.parse(value))
      d.setMinutes(d.getMinutes() + d.getTimezoneOffset())
      return d
    },
    inputType: InputTypes.date,
    toDb: (val: Date) => {
      if (!val) return null!
      return ValueConverters.DateOnly.fromJson!(
        ValueConverters.DateOnly.toJson!(val),
      )
    }, //when using date storage,  the database expects and returns a date local and every where else we reflect on date iso
    fromDb: (val: Date) => {
      return ValueConverters.Date.fromDb!(val)
    },
    fieldTypeInDb: 'date',
    displayValue: (value: Date) => {
      if (!value) return ''
      return value.toLocaleDateString(undefined)
    },
  }
  static readonly DateOnlyString: ValueConverter<Date> & { zeroDate: Date } = {
    ...ValueConverters.DateOnly,
    fieldTypeInDb: 'char(8)',
    toDb: (d: Date) => {
      if (d === zeroDate) return '00000000'
      let val = ValueConverters.DateOnly.toJson!(d)
      if (!val) return undefined
      return val.replace(/-/g, '')
    },
    fromDb: (val: string) => {
      if (val === null) return null!
      if (!val) return undefined!
      if (val === '00000000') return zeroDate
      return new Date(
        Number(val.substring(0, 4)),
        Number(val.substring(4, 6)) - 1,
        Number(val.substring(6, 8)),
      )
    },
    zeroDate,
  }

  static readonly Boolean: ValueConverter<Boolean> = {
    toDb: (val: boolean) => val,
    inputType: InputTypes.checkbox,
    fromDb: (value: any) => {
      return ValueConverters.Boolean.fromJson!(value)
    },
    fromJson: (value) => {
      if (typeof value === 'boolean') return value
      if (value === 1) return true
      if (value !== undefined && value !== null) {
        return value.toString().trim().toLowerCase() == 'true'
      }
      return value
    },
    toJson: (x) => x,
    fromInput: (x) => ValueConverters.Boolean.fromJson!(x),
    toInput: (x) => ValueConverters.Boolean.toJson!(x),
  }

  static readonly Number: ValueConverter<number> = {
    fromDb: (value) => {
      if (value === null) return null!
      if (value !== undefined) return +value
      return undefined!
    },
    toDb: (value) => value,
    fromJson: (value) => ValueConverters.Number.fromDb!(value),
    toJson: (value) => ValueConverters.Number.toDb!(value),
    fromInput: (x, type) => {
      if (x === null) return null!
      if (x === undefined) return undefined!
      // Clearing a number input gives an empty string, which is "no
      // value" (like the Date converter), not zero: `+''` is 0, so a
      // cleared field would silently become 0 and pass `required`.
      if (x === '') return undefined!
      return +x
    },
    toInput: (x, type) => {
      return x?.toString() ?? ''
    },
    inputType: InputTypes.number,
  }
  static readonly String: ValueConverter<String> = {
    fromDb: enforceString,
    toDb: enforceString,
    fromJson: enforceString,
    toJson: enforceString,
    fromInput: enforceString,
    toInput: enforceString,
  }
  static readonly Integer: ValueConverter<number> = {
    ...ValueConverters.Number,
    toJson: (value) => {
      let val = ValueConverters.Number.toDb!(value)
      if (!val) return val
      return +(+val).toFixed(0)
    },
    toDb: (value) => ValueConverters.Integer.toJson!(value),
    fieldTypeInDb: 'integer',
  }
  static readonly Default: Required<ValueConverter<any>> = {
    fromJson: (x) => x,
    toJson: (x) => x,
    fromDb: (x) => ValueConverters.JsonString.fromDb!(x),
    toDb: (x) => ValueConverters.JsonString.toDb!(x),
    fromInput: (x) => ValueConverters.Default.fromJson(x),
    toInput: (x) => ValueConverters.Default.toJson(x),
    toDbSql: (x) => x,
    displayValue: (x) => x + '',
    fieldTypeInDb: '',
    inputType: 'text',
  }
  static readonly JsonString: ValueConverter<any> = {
    fromJson: (x) => x,
    toJson: (x) => x,
    fromDb: (x) =>
      x == null
        ? null
        : x
          ? JSON.parse(ValueConverters.JsonString.fromJson!(x))
          : undefined,
    toDb: (x) =>
      x !== undefined
        ? x === null
          ? null
          : JSON.stringify(ValueConverters.JsonString.toJson!(x))
        : undefined,
    fromInput: (x) => ValueConverters.JsonString.fromJson!(x),
    toInput: (x) => ValueConverters.JsonString.toJson!(x),
  }
  static readonly JsonValue: ValueConverter<any> = {
    fromJson: (x) => x,
    toJson: (x) => x,
    fromDb: (x) => x,
    toDb: (x) => x,
    fromInput: (x) => ValueConverters.JsonString.fromJson!(x),
    toInput: (x) => ValueConverters.JsonString.toJson!(x),
    fieldTypeInDb: 'json',
  }
}
export function fromDbColumn(
  field: FieldMetadata,
  value: any,
  storage: JsonColumnStorage,
) {
  if (storage === 'text' && field.valueConverter.fieldTypeInDb === 'json') {
    // SQLite gives a json column numeric affinity, so a stored 0 comes back as
    // the number 0. A not null json column also defaults to 0 there, so only a
    // nullable column can tell a stored 0 from an unset value.
    if (value === 0 && field.allowNull) return 0
    return ValueConverters.JsonString.fromDb!(value)
  }
  return field.valueConverter.fromDb(value)
}

export function toDbColumn(
  field: FieldMetadata,
  value: any,
  storage: JsonColumnStorage,
) {
  if (
    (storage === 'text' || storage === 'textOnWrite') &&
    field.valueConverter.fieldTypeInDb === 'json'
  )
    return ValueConverters.JsonString.toDb!(value)
  return field.valueConverter.toDb(value)
}

function enforceString(value: string) {
  if (value === null || value === undefined) return value
  if (typeof value !== 'string') return (value as any).toString()
  return value
}
