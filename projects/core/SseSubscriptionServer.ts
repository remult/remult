import type { GenericRequestInfo, GenericResponse } from './server/index.js'
import type { SubscriptionServerRouteApi } from './server/remult-api-server.js'
import type { Remult } from './src/context.js'
import type { DataApiResponse } from './src/data-api.js'
import { ConnectionNotFoundError } from './src/live-query/SseSubscriptionClient.js'
import { streamUrl } from './src/live-query/SubscriptionChannel.js'
import type { ServerEventChannelSubscribeDTO } from './src/live-query/SubscriptionChannel.js'
import type { SubscriptionServer } from './src/live-query/SubscriptionServer.js'

/** Keep below typical proxy idle (30s) and Heroku H15 (55s). */
export const ssePingMs = 15_000

export class SseSubscriptionServer implements SubscriptionServer {
  initApiServer(api: SubscriptionServerRouteApi) {
    const streamPath = '/' + streamUrl
    // `initRequest` can set a different server per request (for example per tenant),
    // the routes must use the same server that messages are published to
    const current = (remult: Remult) =>
      remult.subscriptionServer instanceof SseSubscriptionServer
        ? remult.subscriptionServer
        : this
    api.addRoute(streamPath, 'get', async ({ remult, req, origRes }) => {
      current(remult).openHttpServerStream(
        req,
        origRes as GenericResponse & ResponseRequiredForSSE,
      )
    })
    api.addRoute(
      streamPath + '/subscribe',
      'post',
      async ({ remult, res, getBody }) => {
        current(remult).subscribeToChannel(await getBody(), res, remult)
      },
    )
    api.addRoute(
      streamPath + '/unsubscribe',
      'post',
      async ({ remult, res, getBody }) => {
        current(remult).subscribeToChannel(await getBody(), res, remult, true)
      },
    )
  }
  //@internal
  subscribeToChannel(
    { channel, clientId }: ServerEventChannelSubscribeDTO,
    res: DataApiResponse,
    remult: Remult,
    remove = false,
  ) {
    for (const c of this.connections) {
      if (c.connectionId === clientId) {
        if (this.canUserConnectToChannel!(channel, remult)) {
          if (remove) delete c.channels[channel]
          else c.channels[channel] = true
          res.success({ status: 'ok' })
          this.debug()
          return
        } else {
          res.forbidden()
          this.debug()
          return
        }
      }
    }
    res.success(ConnectionNotFoundError)
  }

  //@internal
  private connections: clientConnection[] = []
  constructor(
    private canUserConnectToChannel?: (
      channel: string,
      remult: Remult,
    ) => boolean,
  ) {
    if (!this.canUserConnectToChannel) {
      this.canUserConnectToChannel = () => true
    }
  }

  async publishMessage<T>(channel: string, message: any) {
    const data = JSON.stringify({ channel, data: message })

    for (const sc of this.connections) {
      if (sc.channels[channel]) {
        this.debugMessageFileSaver(sc.connectionId, channel, message)
        sc.write(data)
      }
    }
  }
  //@internal
  debugMessageFileSaver = (id: string, channel: string, message: any) => {}

  //@internal
  openHttpServerStream(
    req: GenericRequestInfo,
    res: GenericResponse & ResponseRequiredForSSE,
  ) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    const cc = new clientConnection(res)
    //const lastEventId = req.headers['last-event-id'];
    this.connections.push(cc)
    this.debug()

    //@ts-ignore
    req.on('close', () => {
      cc.close()
      this.connections = this.connections.filter((s) => s !== cc)
      this.debug()
    })
    return cc
  }
  //@internal
  debug() {
    this.debugFileSaver(
      this.connections.map((x) => ({
        id: x.connectionId,
        channels: x.channels,
      })),
    )
  }
  //@internal
  debugFileSaver: (x: any) => void = () => {}
}
export interface ResponseRequiredForSSE {
  write(data: string): void
  writeHead(status: number, headers: any): void
  flush?(): void
}
export class clientConnection {
  channels: Record<string, boolean> = {}
  timeOutRef?: NodeJS.Timeout
  close() {
    if (this.timeOutRef) clearTimeout(this.timeOutRef)
    this.closed = true
  }
  closed = false
  write(eventData: string, eventType = 'message'): void {
    let event = 'event:' + eventType
    // if (id != undefined)
    //     event += "\nid:" + id;
    this.response.write(event + '\ndata:' + eventData + '\n\n')
    if (this.response.flush) this.response.flush()
  }
  connectionId = crypto.randomUUID()
  constructor(public response: GenericResponse & ResponseRequiredForSSE) {
    this.write(this.connectionId, 'connectionId')
    this.sendLiveMessage()
  }
  sendLiveMessage() {
    if (this.closed) return
    this.write('', 'keep-alive')
    this.timeOutRef = setTimeout(() => {
      this.sendLiveMessage()
    }, ssePingMs)
  }
}
