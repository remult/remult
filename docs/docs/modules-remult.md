---
llm: "Modules shipped in the remult package - Better-Auth database adapter (remult/module/better-auth), entity generation, options."
---

# Remult modules

Modules shipped in the `remult` package, under `remult/module/*`.

## Better-Auth

A database adapter for [better-auth](https://www.better-auth.com/): its users, sessions, accounts and verifications are remult entities.

The easiest way to get it is `npm init remult@latest` and pick Better-Auth.

### Setup

`better-auth` (1.7+) is an optional peer dependency, install it next to `remult`.

```ts
import { betterAuth } from 'better-auth'
import { remultAdapter } from 'remult/module/better-auth'
import { authEntities } from './authEntities.js'

export const auth = betterAuth({
  database: remultAdapter({ authEntities }),
})
```

Add `Object.values(authEntities)` to the `entities` of your api.

### Options

| Option         | Default                   | Description                                                                                     |
| -------------- | ------------------------- | ----------------------------------------------------------------------------------------------- |
| `authEntities` |                           | Entities written by the better-auth CLI. `{}` until they exist.                                 |
| `singular`     | `false`                   | Table names are plural by default (`users`, `sessions`, ...). `true` for `user`, `session`, ... |
| `dataProvider` | the default data provider | Pass your api's one when better-auth may start before your api.                                 |
| `debugLogs`    | `false`                   | better-auth's adapter logs.                                                                     |

### Generating the entities

```sh
npx @better-auth/cli@latest generate --config ./auth.ts --output ./authEntities.ts
```

The first time, use `authEntities: {}` in your config: the file doesn't exist yet. It writes:

- `authEntities.ts`: one entity per better-auth table (plugins and `additionalFields` included), relations on the foreign keys, and the `authEntities` export.
- `Roles_Auth.ts` beside it, only if missing: add your own roles there, it's kept.

The generated entities are a default, edit them as you like:

- `Roles_Auth.Auth_Admin` can do anything, a signed in user reads the `id`, `name` and `image` of the users.
- Tokens, passwords and the verification `identifier` and `value` (they hold reset tokens) are generated with `includeInApi: false`.

Running it again overwrites `authEntities.ts`: check the diff.

::: tip
The session `token` is looked up on each session check: add a unique index on it in your database (`Validators.unique()` creates none).
:::
