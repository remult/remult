import type { BetterAuthDBSchema, DBFieldAttribute } from 'better-auth/db'

const REGEX_BLOCK_COMMENT = /\/\*.*\*\/\s*/

// generated as includeInApi: false (verification identifier holds reset tokens)
const SECRET = [
  'token',
  'password',
  'accessToken',
  'refreshToken',
  'idToken',
  'identifier',
  'value',
]
const READ_ONLY = [
  'createdAt',
  'updatedAt',
  'token',
  'accountId',
  'providerId',
  'accessToken',
  'refreshToken',
  'idToken',
  'password',
]
// a signed in user reads these of the other users, the rest is for the admin
const USER_PUBLIC = ['name', 'image']

// better-auth's config loader rejects definite assignments (`x!: T`), so every field gets a value
const TYPES: Record<string, [decorator: string, init: string]> = {
  string: ['string', ` = ''`],
  'string[]': ['json', `: string[] = []`],
  number: ['integer', ` = 0`],
  'number[]': ['json', `: number[] = []`],
  boolean: ['boolean', ` = false`],
  date: ['date', ` = new Date()`],
}

const ROLES_FILE = 'Roles_Auth.ts'
const ROLES_CODE = `// Following remult module convention.
export const Roles_Auth = {
  Auth_Admin: "Auth.Admin",
} as const
`

type Naming = {
  serialId: boolean
  className: (modelName: string) => string
  tableName: (modelName: string) => string
}

export function generateEntities(tables: BetterAuthDBSchema, naming: Naming) {
  const entities = Object.entries(tables).map(([key, model]) =>
    entity(key === 'user', model, naming),
  )
  const classNames = Object.values(tables).map((m) =>
    naming.className(m.modelName),
  )
  return `import { Allow, Entity, Fields, Relations, Validators } from 'remult'
import { Roles_Auth } from './Roles_Auth.js'

${entities.join('\n\n')}

export const authEntities = { ${classNames.join(', ')} }
`
}

export async function writeRolesFile(schemaFile: string) {
  const { existsSync, writeFileSync } = await import('node:fs')
  const { dirname, join } = await import('node:path')
  const file = join(dirname(schemaFile), ROLES_FILE)
  // keep roles the app already added
  if (!existsSync(file)) writeFileSync(file, ROLES_CODE)
}

function entity(
  isUser: boolean,
  { modelName, fields }: BetterAuthDBSchema[string],
  naming: Naming,
) {
  const cls = naming.className(modelName)
  const options = isUser
    ? `{
  // admin can do anything
  allowApiCrud: Roles_Auth.Auth_Admin,
  // signed in users read id, ${USER_PUBLIC.join(' and ')}
  allowApiRead: Allow.authenticated,
}`
    : `{ allowApiCrud: Roles_Auth.Auth_Admin }`
  // better-auth generates the id and passes it to create()
  const id = naming.serialId
    ? `@Fields.autoIncrement({ required: true, allowApiUpdate: false })\nid = 0`
    : `@Fields.string({ required: true, minLength: 8, maxLength: 40, validate: Validators.unique(), allowApiUpdate: false })\nid = ''`
  const body = [
    id,
    ...Object.entries(fields).map((f) => field(cls, isUser, f, naming)),
  ]
    .join('\n\n')
    .split('\n')
    .map((line) => (line ? `  ${line}` : line))
    .join('\n')
  return `@Entity<${cls}>('${naming.tableName(modelName)}', ${options})
export class ${cls} {
${body}
}`
}

function field(
  cls: string,
  isUser: boolean,
  [key, attr]: [string, DBFieldAttribute],
  naming: Naming,
) {
  // plugin fields (additionalFields) may omit fieldName
  const { fieldName = key, type, required, unique, references } = attr
  const typeDef = TYPES[type as string]
  if (!typeDef)
    throw new Error(
      `better-auth: unsupported type ${JSON.stringify(type)} on ${cls}.${fieldName}`,
    )
  const decorator =
    type === 'date' && (key === 'createdAt' || key === 'updatedAt')
      ? key
      : typeDef[0]

  // a default date on an optional field would read as an expiry (accessTokenExpiresAt)
  const nullDate = type === 'date' && !required

  const validate = [
    unique && 'Validators.unique()',
    key === 'email' && 'Validators.email()',
  ].filter(Boolean)
  const props = Object.entries({
    required,
    allowNull: nullDate || undefined,
    defaultValue: defaultValue(attr.defaultValue),
    validate: validate.length > 1 ? `[${validate.join(', ')}]` : validate[0],
    allowApiUpdate: READ_ONLY.includes(key) ? false : undefined,
    includeInApi:
      SECRET.includes(key) || key.includes('email')
        ? false
        : isUser && !USER_PUBLIC.includes(key)
          ? 'Roles_Auth.Auth_Admin'
          : undefined,
  })
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${v}`)
  const code = `@Fields.${decorator}(${props.length ? `{ ${props.join(', ')} }` : ''})\n${fieldName}${nullDate ? '?: Date' : typeDef[1]}`
  if (!references) return code

  if (references.field !== 'id')
    throw new Error(
      `better-auth: ${cls}.${fieldName} references ${references.model}.${references.field}, only id is supported`,
    )
  const to = naming.className(references.model)
  const relation = fieldName.endsWith('Id')
    ? fieldName.slice(0, -2)
    : `${fieldName}Ref`
  return `${code}
@Relations.toOne<${cls}, ${to}>(() => ${to}, '${fieldName}')
${relation}?: ${to}`
}

function defaultValue(value: DBFieldAttribute['defaultValue']) {
  // remult's defaultValue is a function
  if (typeof value === 'function')
    return value.toString().replace(REGEX_BLOCK_COMMENT, '')
  if (value !== undefined) return `() => ${JSON.stringify(value)}`
}
