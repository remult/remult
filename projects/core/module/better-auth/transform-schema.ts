import type { BetterAuthDBSchema, DBFieldAttribute } from 'better-auth/db'
import { RemultBetterAuthError } from './error.js'

const REGEX_BLOCK_COMMENT = /\/\*.*\*\//
// never sent over the remult api, not even to an admin
const SECRET_FIELDS = [
  'token',
  'password',
  'accessToken',
  'refreshToken',
  'idToken',
]
const USER_MODELS = ['user', 'users']
// a signed in user reads these of the other users, the rest is for the admin
const USER_PUBLIC_FIELDS = ['name', 'image']

export const ROLES_AUTH_FILE = 'Roles_Auth.ts'
export const ROLES_AUTH_CODE = `// Following remult module convention.
export const Roles_Auth = {
  Auth_Admin: "Auth.Admin",
} as const
`

type ModelSchema = BetterAuthDBSchema[string]
type TransformSchemaOptions = {
  useNumberId?: boolean
  getClassName: (modelName: string) => string
  getTableName: (modelName: string) => string
}

export function transformSchema(
  tables: BetterAuthDBSchema,
  options: TransformSchemaOptions,
) {
  const models = Object.values(tables)
  const entities = models
    .map((model) => transformModel(model, options))
    .join('\n\n\n')
  const classNames = models.map((m) => options.getClassName(m.modelName))

  return trimLines(`
	import {Allow, Entity, Fields, Relations, Validators} from 'remult'
	import { Roles_Auth } from './Roles_Auth.js'

	{{ENTITIES}}

	export const authEntities = { ${classNames.join(', ')} }
	`).replace('{{ENTITIES}}', entities)
}

function transformModel(
  { modelName, fields }: ModelSchema,
  { useNumberId = false, getClassName, getTableName }: TransformSchemaOptions,
) {
  const className = getClassName(modelName)
  const entity = trimLines(`
	@Entity<${className}>('${getTableName(modelName)}', ${entityOptions(modelName)})
	export class ${className} {
		{{FIELDS}}
	}
	`)

  // plugin fields (e.g. additionalFields) may omit fieldName: fall back to the key
  const transformedFields = Object.entries(fields)
    .map(([key, { fieldName, ...attrs }]) => ({
      fieldName: fieldName ?? key,
      ...attrs,
    }))
    .map((f) => transformField(modelName, f, { getClassName }))

  const allFields = [idField({ useNumberId }), ...transformedFields]
  return entity.replace('{{FIELDS}}', trimLines(allFields.join('\n\n'), true))
}

function entityOptions(modelName: string) {
  if (USER_MODELS.includes(modelName)) {
    return `{
			// admin can do anything
			allowApiCrud: Roles_Auth.Auth_Admin,
			// signed in users read id, ${USER_PUBLIC_FIELDS.join(' and ')}
			allowApiRead: Allow.authenticated
		}`
  }
  return `{ allowApiCrud: Roles_Auth.Auth_Admin }`
}

// better-auth's config loader rejects definite assignments (`x!: T`), so every field gets a value
function idField({ useNumberId }: { useNumberId: boolean }) {
  if (useNumberId) {
    return `@Fields.autoIncrement({required: true, allowApiUpdate: false})
		id = 0`
  }
  // better-auth generates the id and passes it to create()
  return `@Fields.string({required: true, minLength: 8, maxLength: 40, validate: Validators.unique(), allowApiUpdate: false})
		id = ''`
}

function transformField(
  modelName: string,
  {
    fieldName = '',
    type,
    required,
    unique,
    references,
    defaultValue,
  }: DBFieldAttribute,
  { getClassName }: { getClassName: (modelName: string) => string },
) {
  if (!fieldName || !type) {
    throw new RemultBetterAuthError(
      `Field without "fieldName" or "type" in model: ${modelName}`,
    )
  }

  const props = fieldProps(modelName, {
    required,
    defaultValue,
    type,
    unique,
    fieldName,
  })

  let field: string
  switch (type) {
    case 'string':
      field = `@Fields.string(${props})
			${fieldName} = ''`
      break
    case 'string[]':
      field = `@Fields.json(${props})
			${fieldName} : string[] = []`
      break
    case 'number':
      field = `@Fields.integer(${props})
			${fieldName} : number`
      break
    case 'number[]':
      field = `@Fields.json(${props})
			${fieldName} : number[] = []`
      break
    case 'boolean':
      field = `@Fields.boolean(${props})
			${fieldName} = false`
      break
    case 'date':
      if (fieldName === 'createdAt') {
        field = `@Fields.createdAt(${props})
				${fieldName} = new Date()`
      } else if (fieldName === 'updatedAt') {
        field = `@Fields.updatedAt(${props})
				${fieldName} = new Date()`
      } else {
        field = `@Fields.date(${props})
				${fieldName} = new Date()`
      }
      break
    default:
      throw new RemultBetterAuthError(
        `Unimplemented field type: ${JSON.stringify({ modelName, fieldName, type, defaultValue })}`,
      )
  }

  if (references) {
    if (references.field !== 'id') {
      throw new RemultBetterAuthError(
        `Model ${modelName} references a non-id field: ${JSON.stringify(references)}`,
      )
    }
    const fromClass = getClassName(modelName)
    const toClass = getClassName(references.model)
    field = `${field}
		@Relations.toOne<${fromClass}, ${toClass}>(() => ${toClass}, "${fieldName}")
		${fieldName.endsWith('Id') ? `${fieldName.slice(0, -2)}?: ${toClass}` : ''}`
  }

  return field.trim()
}

function fieldProps(
  modelName: string,
  { required, defaultValue, type, unique, fieldName = '' }: DBFieldAttribute,
): string {
  const props = Object.entries({
    required,
    defaultValue: defaultValueProp(defaultValue),
    validate: validators({ type, unique, fieldName }),
    allowApiUpdate: allowApiUpdate({ type, fieldName }),
    includeInApi: includeInApi(modelName, fieldName),
  })
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${v}`)

  return props.length > 0 ? `{${props.join(', ')}}` : ''
}

function includeInApi(modelName: string, fieldName: string) {
  if (fieldName.includes('email') || SECRET_FIELDS.includes(fieldName))
    return false
  if (
    USER_MODELS.includes(modelName) &&
    !USER_PUBLIC_FIELDS.includes(fieldName)
  )
    return 'Roles_Auth.Auth_Admin'
  return undefined
}

function allowApiUpdate({
  type,
  fieldName,
}: {
  type: DBFieldAttribute['type']
  fieldName: string
}) {
  if (type === 'date' && ['createdAt', 'updatedAt'].includes(fieldName))
    return false
  if (
    [
      'token',
      'accountId',
      'providerId',
      'accessToken',
      'refreshToken',
      'password',
    ].includes(fieldName)
  )
    return false
  return undefined
}

function validators({
  type,
  unique,
  fieldName,
}: {
  type: DBFieldAttribute['type']
  unique?: boolean
  fieldName: string
}) {
  const v = [
    unique ? 'Validators.unique()' : undefined,
    type === 'string' && fieldName === 'email'
      ? 'Validators.email()'
      : undefined,
  ].filter((x) => x !== undefined)

  return v.length > 1 ? `[${v.join(', ')}]` : v[0]
}

function defaultValueProp(defaultValue: DBFieldAttribute['defaultValue']) {
  // remult defaultValue is a function
  if (typeof defaultValue === 'function')
    return defaultValue.toString().replace(REGEX_BLOCK_COMMENT, '')
  if (defaultValue !== undefined) return `() => ${JSON.stringify(defaultValue)}`
  return undefined
}

function trimLines(str: string, indent = false) {
  const prefix = indent ? '  ' : ''
  return str
    .trim()
    .split('\n')
    .map((line) => (line.trim() ? prefix + line.trim() : ''))
    .join('\n')
}
