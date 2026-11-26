import { IncomingMessage, ServerResponse } from 'http'
import { PersonToAlbum } from './function'
import { LinkConfig } from './types'

/**
 * The Immich person-to-album HTTP app.
 *
 * A single request handler, so that it can be used directly by supertest, or
 * mounted into an HTTP server.
 */
export interface App {
  (req: IncomingMessage, res: ServerResponse): void | Promise<void>
}

/** Send a JSON response with a status code. */
function sendJson (res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** Read the JSON body of an incoming request. */
function readBody (req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) { resolve(undefined); return }
      try { resolve(JSON.parse(raw)) } catch (e) { reject(e) }
    })
    req.on('error', reject)
  })
}

/**
 * Add the assets that match a person-album link to that album, and return the
 * ids of the assets that were added to the album.
 */
async function addToAlbum (personToAlbum: PersonToAlbum, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: unknown
  try {
    body = await readBody(req)
  } catch (e) {
    sendJson(res, 400, { error: 'Invalid JSON body' })
    return
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendJson(res, 400, { error: 'Invalid link: expected a JSON object body' })
    return
  }
  const link = body as LinkConfig
  try {
    personToAlbum.normaliseLink(link)
  } catch (e) {
    sendJson(res, 400, { error: e instanceof Error ? e.message : String(e) })
    return
  }
  try {
    const added = await personToAlbum.processLink(link)
    sendJson(res, 200, { added })
  } catch (e) {
    sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) })
  }
}

/**
 * Create the request handler of the Immich person-to-album HTTP app.
 */
export function createApp (personToAlbum: PersonToAlbum = new PersonToAlbum()): App {
  const app: App = async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase()
    const pathname = (req.url ?? '/').split('?')[0]
    if (method === 'POST' && pathname === '/person-links') {
      await addToAlbum(personToAlbum, req, res)
      return
    }
    sendJson(res, 404, { error: `Unknown route: ${method} ${pathname}` })
  }
  return app
}
