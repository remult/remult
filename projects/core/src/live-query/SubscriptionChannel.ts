import type { Remult } from '../context.js'
import { Sort } from '../sort.js'
import { remult as defaultRemult } from '../remult-proxy.js'
import type {
  FindOptions,
  LiveQueryChangeInfo,
  Repository,
} from '../remult3/remult3.js'
import { getRepositoryInternals } from '../remult3/repository-internals.js'

export const streamUrl = 'stream'
//@internal
export class LiveQuerySubscriber<entityType> {
  sendDefaultState(onResult: (info: LiveQueryChangeInfo<entityType>) => void) {
    onResult(
      this.createReducerType(
        () => [...this.defaultQueryState],
        this.allItemsMessage(this.defaultQueryState),
      ),
    )
  }
  queryChannel: string
  subscribeCode?: () => void
  unsubscribe: VoidFunction = () => {}
  unsubscribeChannel: VoidFunction = () => {}
  unsubscribeQuery: VoidFunction = () => {}
  snapshotReady = false
  droppedWhilePending = false
  async setAllItems(result: any[]) {
    // server re-registers the query at version 0; reset before the await so a
    // version message landing mid-parse is judged against the new baseline
    this.version = 0
    const items = await getRepositoryInternals(this.repo)._fromJsonArray(
      result,
      this.query.options,
    )
    this.forListeners((listener) => {
      listener(() => {
        return items
      })
    }, this.allItemsMessage(items))
    this.snapshotReady = true
  }

  private allItemsMessage(items: entityType[]): LiveQueryChange[] {
    return [
      {
        type: 'all',
        data: items,
      },
    ]
  }

  forListeners(
    what: (
      listener: (
        reducer: LiveQueryChangeInfo<entityType>['applyChanges'],
      ) => void,
    ) => void,
    changes: LiveQueryChange[],
  ) {
    what((reducer) => {
      this.defaultQueryState = reducer(this.defaultQueryState)
    })

    for (const l of this.listeners) {
      what((reducer) => {
        l.next(this.createReducerType(reducer, changes))
      })
    }
  }

  private createReducerType(
    applyChanges: LiveQueryChangeInfo<entityType>['applyChanges'],
    changes: LiveQueryChange[],
  ): LiveQueryChangeInfo<entityType> {
    return {
      applyChanges,
      changes,
      items: this.defaultQueryState,
    }
  }

  async handle(messages: LiveQueryChange[]) {
    // the pending snapshot supersedes anything in flight; the keep-alive
    // after it lands catches whatever was dropped here
    if (!this.snapshotReady) {
      this.droppedWhilePending = true
      return
    }
    const ver = messages.find(
      (m): m is Extract<LiveQueryChange, { type: 'version' }> =>
        m.type === 'version',
    )
    // any gap, forward or backward, means a message was missed or two servers
    // published the same version with different diffs: refetch instead of drop
    if (ver && ver.from !== this.version) {
      this.version = ver.to
      this.subscribeCode?.()
      return
    }
    // bump before the await below, so a second message delivered in the same
    // tick is judged against this one and not mistaken for a gap
    if (ver) this.version = ver.to
    const data = messages.filter((m) => m.type !== 'version')
    {
      let x = data.filter(({ type }) => type == 'add' || type == 'replace')
      let loadedItems = await getRepositoryInternals(this.repo)._fromJsonArray(
        x.map((m) => m.data.item),
        this.query.options,
      )
      for (let index = 0; index < x.length; index++) {
        const element = x[index]
        element.data.item = loadedItems[index]
      }
    }

    this.forListeners((listener) => {
      listener((items, { pos = 'auto' } = {}) => {
        if (!items) items = []
        for (const message of data) {
          switch (message.type) {
            case 'all':
              this.setAllItems(message.data)
              break
            case 'replace': {
              items = items.map((x) =>
                this.repo.metadata.idMetadata.getId(x) === message.data.oldId
                  ? message.data.item
                  : x,
              )
              break
            }
            case 'add':
              items = items.filter(
                (x) =>
                  this.repo.metadata.idMetadata.getId(x) !==
                  this.repo.metadata.idMetadata.getId(message.data.item),
              )
              if (pos === 'first') items.unshift(message.data.item)
              else items.push(message.data.item)
              break
            case 'remove':
              items = items.filter(
                (x) =>
                  this.repo.metadata.idMetadata.getId(x) !== message.data.id,
              )
              break
          }
        }
        const orderBy =
          this.query.options.orderBy ??
          this.repo.metadata.options.defaultOrderBy
        if (
          pos === 'auto' &&
          orderBy &&
          data.some((m) => m.type === 'add' || m.type === 'replace')
        ) {
          const o = Sort.translateOrderByToSort(this.repo.metadata, orderBy)
          items.sort((a: any, b: any) => o.compare(a, b))
        }
        return items
      })
    }, data)
    if (!ver && data.length > 0) this.version++
  }

  defaultQueryState: entityType[] = []
  listeners: SubscriptionListener<LiveQueryChangeInfo<entityType>>[] = []
  id = String(crypto.randomUUID())
  version = 0
  constructor(
    private repo: Repository<entityType>,
    private query: SubscribeToQueryArgs<entityType>,
    userId: string | undefined,
  ) {
    this.queryChannel = `users:${userId}:queries:${this.id}`
    this.id = this.queryChannel
  }
}

export interface SubscriptionListener<type> {
  next(message: type): void
  error(err: any): void
  complete(): void
  /** The connection was re-established; messages published meanwhile were lost, refetch state if needed. */
  reconnect?(): void
}

export type Unsubscribe = VoidFunction
//@internal
export function onBrowserForeground(handler: VoidFunction): Unsubscribe {
  if (typeof document === 'undefined') return () => {}
  function onForeground() {
    if (document.visibilityState === 'hidden') return
    handler()
  }
  document.addEventListener('visibilitychange', onForeground)
  window.addEventListener('online', onForeground)
  window.addEventListener('pageshow', onForeground)
  return () => {
    document.removeEventListener('visibilitychange', onForeground)
    window.removeEventListener('online', onForeground)
    window.removeEventListener('pageshow', onForeground)
  }
}
export interface SubscriptionClientConnection {
  subscribe(
    channel: string,
    onMessage: (message: any) => void,
    onError: (err: any) => void,
  ): Promise<Unsubscribe>
  close(): void
  /** SSE clients set this; missing means no heartbeat tracking (Ably, tests). */
  lastServerEvent?: number
  /** Foreground / online: reconnect now, skip backoff. `force` kills an OPEN zombie. */
  resume?: (force?: boolean) => void
}

export interface SubscriptionClient {
  openConnection(
    onReconnect: VoidFunction,
  ): Promise<SubscriptionClientConnection>
}

export const liveQueryKeepAliveRoute = '_liveQueryKeepAlive'

interface SubscribeToQueryArgs<entityType = unknown> {
  entityKey: string
  options: FindOptions<entityType>
}
export declare type LiveQueryChange =
  | {
      type: 'all'
      data: any[]
    }
  | {
      type: 'add'
      data: any
    }
  | {
      type: 'replace'
      data: {
        oldId: any
        item: any
      }
    }
  | {
      type: 'remove'
      data: { id: any }
    }
  | {
      type: 'version'
      from: number
      to: number
    }
//@internal
export interface SubscribeResult {
  result: []
  queryChannel: string
}

//@internal
export interface ServerEventChannelSubscribeDTO {
  clientId: string
  channel: string
}
/**
 * The `SubscriptionChannel` class is used to send messages from the backend to the frontend,
 * using the same mechanism used by live queries.
 *
 * @template messageType The type of the message that the channel will handle.
 * @example
 * ```ts
 * // Defined in code that is shared between the frontend and the backend
 * export const notif = new SubscriptionChannel<{ coolInfo: string }>("notif");
 *
 * // Backend: Publishing a message
 * notif.publish({ coolInfo: "Message coming from the backend" });
 *
 * // Frontend: Subscribing to messages
 * notif.subscribe((message) => {
 *     console.log(`Something exciting happened: ${message.coolInfo}`);
 * });
 *
 * // Note: If you want to publish from the frontend, use a BackendMethod for that.
 * ```
 *  ---
 *
 *  ### Use cases:
 *
 *  #### A user _(Paul)_ wants to notify everyone _(Eric & Simona)_
 *  ```ts
 *  // shared code between the frontend and the backend
 *  export const notif = new SubscriptionChannel<{ from: UserInfo, msg: string }>("notif");
 *
 *  // Frontend, Paul can call a BackendMethod to send his message
 *  NotificationController.send("Hello everyone!")
 *
 *  // Backend
 *  export class NotificationController {
 *    @BackendMethod({ allowed: true })
 *    static async send(message: string) {
 *      notif.publish({ from: remult.user, msg: message });
 *    }
 *  }
 *
 *  // Frontend: Eric & Simona can subscribe to messages
 *  notif.subscribe((message) => {
 *    if (message.from === remult.user) return;
 *    console.log(`Message from ${message.from.name}: ${message.msg}`);
 *  });
 *  ```
 *
 *  #### A complex chart that needs to be updated on multiple changes
 *  ```ts
 *  // shared code between the frontend and the backend
 *  export const chart = new SubscriptionChannel<{ kind: "pie" | "bar" | "line", data: number[] }>("chart");
 *
 *  // Entity
 *  @Entity<Task>("tasks", {
 *    saved: async (e) => {
 *      if (e.completed) chart.publish({ kind: "pie", data: [1, 2, 3] });
 *    }
 *  })
 *  export class Task { ... }
 *
 *  // Frontend: in the chart component, we can subscribe to messages
 *  chart.subscribe((message) => {
 *    chartData = message.data;
 *  });
 *  ```
 *
 *  #### Recovering after a dropped connection
 *  Messages published while the connection was down are not replayed.
 *  Use the `reconnect` listener to refetch state:
 *  ```ts
 *  chart.subscribe({
 *    next: (message) => (chartData = message.data),
 *    reconnect: () => loadChartData(),
 *  });
 *  ```
 *
 */
export class SubscriptionChannel<messageType> {
  /**
   * Constructs a new `SubscriptionChannel` instance.
   *
   * @param {string} channelKey The key that identifies the channel.
   */
  constructor(public channelKey: string) {}
  /**
   * Publishes a message to the channel. This method should only be used on the backend.
   *
   * @param {messageType} message The message to be published.
   * @param {Remult} [remult] An optional instance of Remult to use for publishing the message.
   */
  publish(message: messageType, remult?: Remult) {
    remult = remult || defaultRemult
    remult.subscriptionServer!.publishMessage(this.channelKey, message)
  }
  /**
   * Subscribes to messages from the channel. This method should only be used on the frontend.
   *
   * @param {(message: messageType) => void} next A function that will be called with each message received.
   * @param {Remult} [remult] An optional instance of Remult to use for the subscription.
   * @returns {Promise<Unsubscribe>} A promise that resolves to a function that can be used to unsubscribe from the channel.
   */
  subscribe(
    next: (message: messageType) => void,
    remult?: Remult,
  ): Promise<Unsubscribe>
  /**
   * Subscribes to messages from the channel using a `SubscriptionListener` object.
   *
   * @param {Partial<SubscriptionListener<messageType>>} listener An object that implements the `SubscriptionListener` interface.
   * @returns {Promise<Unsubscribe>} A promise that resolves to a function that can be used to unsubscribe from the channel.
   */
  subscribe(
    listener: Partial<SubscriptionListener<messageType>>,
  ): Promise<Unsubscribe>
  //@internal
  subscribe(
    next:
      | ((message: messageType) => void)
      | Partial<SubscriptionListener<messageType>>,
    remult?: Remult,
  ): Promise<Unsubscribe> {
    remult = remult || defaultRemult

    let listener = next as Partial<SubscriptionListener<messageType>>
    if (typeof next === 'function') {
      listener = {
        next,
      }
    }
    listener.error ??= () => {}
    listener.complete ??= () => {}

    return remult.liveQuerySubscriber.subscribeChannel(
      this.channelKey,
      listener as SubscriptionListener<messageType>,
    )
  }
}

//TODO2 - consider moving the queued job mechanism into this.
