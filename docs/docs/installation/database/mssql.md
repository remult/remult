---
llm: "Microsoft SQL Server via createMssqlDataProvider from remult/mssql (mssql package, tedious driver), or reuse an existing mssql ConnectionPool. Knex with the mssql client is still supported."
---

# Microsoft SQL Server

Remult has a native SQL Server provider built on the [`mssql`](https://www.npmjs.com/package/mssql) package (which uses the `tedious` driver and provides connection pooling and transactions).

### Step 1: Install the `mssql` package

```sh
npm i mssql
```

### Step 2: Set the `dataProvider` Property

```ts{5,9-22}
// index.ts

import express from "express"
import { remultApi } from "remult/remult-express"
import { createMssqlDataProvider } from "remult/mssql"

const app = express()

app.use(
  remultApi({
    dataProvider: createMssqlDataProvider({
      // an `mssql` config object, or a connection string
      server: "127.0.0.1", // SQL Server address
      database: "test", // Your database name
      user: "your_database_user",
      password: "your_database_password",
      options: {
        encrypt: false, // Set to true if using Azure
        trustServerCertificate: true,
        instanceName: "sqlexpress", // Optional: Define the SQL Server instance name
      },
    }),
  })
)
```

### Alternative: Use an Existing `mssql` Connection Pool

```ts
import express from 'express'
import sql from 'mssql'
import { SqlDatabase } from 'remult'
import { MssqlDataProvider } from 'remult/mssql'
import { remultApi } from 'remult/remult-express'

const pool = await new sql.ConnectionPool({
  server: '127.0.0.1',
  database: 'test',
  user: 'your_database_user',
  password: 'your_database_password',
  options: { encrypt: false },
}).connect()

const app = express()

app.use(
  remultApi({
    dataProvider: new SqlDatabase(new MssqlDataProvider(pool)),
  }),
)
```

### Using the `mssql` Object Directly

For what remult doesn't cover (bulk insert, table valued parameters, streaming ...), `MssqlDataProvider.getDb()` returns the `mssql` `ConnectionPool`.

```ts
import { MssqlDataProvider } from 'remult/mssql'

const result = await MssqlDataProvider.getDb()
  .request()
  .query('select count(*) as c from tasks')
```

### Notes

- Inserts and updates are followed by a read of the saved row by id, since SQL Server's `OUTPUT` clause can't be appended the way `returning` is in other databases.
- `Fields.json` and `Fields.object` are stored in `nvarchar(max)` columns.
- `Date` values are sent as `datetime2`.

### Alternative: Use Knex

Remult can also connect to SQL Server through `knex` with the `mssql` client (`tedious` driver):

```sh
npm i knex tedious
```

```ts
import { createKnexDataProvider } from 'remult/remult-knex'

const dataProvider = createKnexDataProvider({
  client: 'mssql',
  connection: {
    server: '127.0.0.1',
    database: 'test',
    user: 'your_database_user',
    password: 'your_database_password',
    options: {
      enableArithAbort: true,
      encrypt: false,
    },
  },
})
```

Or pass an existing `knex` instance: `new KnexDataProvider(knexDb)`.
