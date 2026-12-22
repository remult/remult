import express from 'express'
import type { AddressInfo } from 'net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import EventSource from 'eventsource'
import { InMemoryDataProvider, remult } from '../../core'
import { remultApi } from '../../core/remult-express.js'
import { SseSubscriptionServer } from '../../core/server/index.js'
import { RemultAsyncLocalStorage } from '../../core/src/context.js'
import { InMemoryLiveQueryStorage } from '../../core/src/live-query/SubscriptionServer.js'
import { Task } from '../../test-servers/shared/Task.js'

describe.sequential('sse subscription server set in initRequest', () => {
  let destroy: () => Promise<void> = async () => {}
  let base = ''
  const sources: EventSource[] = []

  beforeAll(async () => {
    const createTenant = () => ({
      dataProvider: new InMemoryDataProvider(),
      liveQueryStorage: new InMemoryLiveQueryStorage(),
      subscriptionServer: new SseSubscriptionServer((channel) =>
        channel.startsWith('allowed:'),
      ),
    })
    const tenants: Record<string, ReturnType<typeof createTenant>> = {
      a: createTenant(),
      b: createTenant(),
    }
    const useTenant = (
      name: string,
      options: { liveQueryStorage?: unknown },
    ) => {
      const tenant = tenants[name]
      remult.user = { id: name }
      remult.dataProvider = tenant.dataProvider
      remult.subscriptionServer = tenant.subscriptionServer
      options.liveQueryStorage = tenant.liveQueryStorage
    }
    const app = express()
    app.use(
      remultApi({
        entities: [Task],
        rootPath: '/:tenant/api',
        initRequest: async (req, options) =>
          useTenant(req.originalUrl.split('/')[1], options),
        contextSerializer: {
          serialize: async () => ({ tenant: remult.user!.id }),
          deserialize: async (json, options) => useTenant(json.tenant, options),
        },
      }),
    )
    await new Promise<void>((res) => {
      const server = app.listen(0, () => {
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        res()
      })
      destroy = () => new Promise((r) => server.close(() => r()))
    })
  })

  afterAll(async () => {
    for (const s of sources) s.close()
    RemultAsyncLocalStorage.disable()
    await destroy()
  })

  const post = (path: string, body: unknown) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  async function connect(tenant: string) {
    const messages: string[] = []
    const source = new EventSource(`${base}/${tenant}/api/stream`)
    sources.push(source)
    source.addEventListener('message', (e) => messages.push(e.data))
    const clientId = await new Promise<string>((res) =>
      (source as any).addEventListener('connectionId', (e: any) => res(e.data)),
    )
    return { messages, clientId }
  }

  it('streams, authorizes and unsubscribes using the server of the request', async () => {
    const a = await connect('a')
    const b = await connect('b')
    const channel = 'allowed:q1'
    for (const [tenant, { clientId }] of Object.entries({ a, b })) {
      await fetch(`${base}/${tenant}/api/tasks?__action=liveQuery-${channel}`)
      const res = await post(`/${tenant}/api/stream/subscribe`, {
        channel,
        clientId,
      })
      expect(await res.json()).toEqual({ status: 'ok' })
    }

    const forbidden = await post('/a/api/stream/subscribe', {
      channel: 'other',
      clientId: a.clientId,
    })
    expect(forbidden.status).toBe(403)

    expect((await post('/a/api/tasks', { title: 'one' })).status).toBe(201)
    await vi.waitFor(() => expect(a.messages.length).toBe(1))
    expect(a.messages[0]).toContain('"type":"add"')

    await post('/a/api/stream/unsubscribe', { channel, clientId: a.clientId })
    expect((await post('/a/api/tasks', { title: 'two' })).status).toBe(201)
    // b's update is a later message, so anything wrongly sent before it has arrived
    expect((await post('/b/api/tasks', { title: 'three' })).status).toBe(201)
    await vi.waitFor(() => expect(b.messages.length).toBe(1))
    expect(b.messages[0]).toContain('three')
    await new Promise((r) => setTimeout(r, 100))
    expect(a.messages.length).toBe(1)
    expect(b.messages.length).toBe(1)
  })
})
