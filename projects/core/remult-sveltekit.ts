import type { RequestEvent, RequestHandler } from '@sveltejs/kit'
import type { ResponseRequiredForSSE } from './SseSubscriptionServer.js'
import type {
  GenericResponse,
  RemultServerCore,
  RemultServerOptions,
  RemultServer,
} from './server/index.js'
import { createRemultServer } from './server/index.js'

// SvelteKit 3 moved `Handle` to `@sveltejs/kit/hooks`: declared here to fit both majors.
type Handle = (input: {
  event: RequestEvent
  resolve: (event: RequestEvent) => Response | Promise<Response>
}) => Response | Promise<Response>

export function remultApi(
  options: RemultServerOptions<RequestEvent>,
): RemultSveltekitServer {
  let result = createRemultServer<RequestEvent>(options, {
    buildGenericRequestInfo: (event) => ({
      internal: {
        url: event.request.url,
        method: event.request.method,
        on: (e: 'close', do1: VoidFunction) => {
          if (e === 'close') {
            ;(event.locals as any)['_tempOnClose'] = do1
          }
        },
      },
      public: { headers: event.request.headers },
    }),
    getRequestBody: (event) => event.request.json(),
  })
  const serverHandler: RequestHandler = async (event) => {
    let sseResponse: Response | undefined = undefined
    ;(event.locals as any)['_tempOnClose'] = () => {}

    const response: GenericResponse & ResponseRequiredForSSE = {
      end: () => {},
      json: () => {},
      send: () => {},
      status: () => {
        return response
      },
      write: () => {},
      writeHead: (status, headers) => {
        if (status === 200 && headers) {
          const contentType = headers['Content-Type']
          if (contentType === 'text/event-stream') {
            const messages: string[] = []
            response.write = (x) => messages.push(x)
            const stream = new ReadableStream({
              start: (controller) => {
                for (const message of messages) {
                  controller.enqueue(message)
                }
                response.write = (data) => {
                  controller.enqueue(data)
                }
              },
              cancel: () => {
                response.write = () => {}
                ;(event.locals as any)['_tempOnClose']()
              },
            })
            sseResponse = new Response(stream, { headers })
          }
        }
      },
    }

    const responseFromRemultHandler = await result.handle(event, response)
    if (sseResponse !== undefined) {
      return sseResponse
    }
    if (responseFromRemultHandler !== undefined) {
      if (responseFromRemultHandler.html)
        return new Response(responseFromRemultHandler.html, {
          status: responseFromRemultHandler.statusCode,
          headers: {
            'Content-Type': 'text/html',
          },
        })
      const res = new Response(JSON.stringify(responseFromRemultHandler.data), {
        status: responseFromRemultHandler.statusCode,
        headers: {
          'Content-Type': 'application/json',
        },
      })
      return res
    }
    return new Response('Not Found', {
      status: 404,
    })
  }
  const handler: Handle = async ({ event, resolve }) => {
    return result.withRemultAsync(event, async () => await resolve(event))
  }
  // Ensure backend methods are included directly (for OpenAPI)
  ;(result as any).getRouteImpl()
  return Object.assign(handler, {
    getRemult: (req: RequestEvent) => result.getRemult(req),
    openApiDoc: (options: { title: string }) => result.openApiDoc(options),
    withRemult<T>(request: RequestEvent, what: () => Promise<T>): Promise<T> {
      return result.withRemultAsync(request, what)
    },
    hookHandler: handler,
    GET: serverHandler,
    PUT: serverHandler,
    POST: serverHandler,
    DELETE: serverHandler,
  })
}

export type RemultSveltekitServer = RemultServerCore<RequestEvent> &
  Handle & {
    withRemult: RemultServer<RequestEvent>['withRemultAsync']
    GET: RequestHandler
    PUT: RequestHandler
    POST: RequestHandler
    DELETE: RequestHandler
  }

/** @deprecated use remultApi instead */
export const remultSveltekit = remultApi
