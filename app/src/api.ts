import { getAllAlbums, getAllPeople, getPersonThumbnail } from '@immich/sdk'
import cron from 'node-cron'
import http from 'http'
import { mkdirSync, renameSync, writeFileSync } from 'fs'
import path from 'path'
import { PersonToAlbum } from './function'
import { pingImmich, reschedule, runSync, status } from './sync'
import { LinkConfig, Logic, User } from './types'

const MAX_BODY = 100 * 1024

export class HttpError extends Error {
  constructor (public status: number, message: string) {
    super(message)
  }
}

export function sendJson (res: http.ServerResponse, code: number, body: object) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

type Body = Record<string, unknown>

function readBody (req: http.IncomingMessage): Promise<Body> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', chunk => {
      data += chunk
      if (data.length > MAX_BODY) reject(new HttpError(413, 'Request is too large'))
    })
    req.on('end', () => {
      try {
        const body = data ? JSON.parse(data) : {}
        if (!body || typeof body !== 'object') throw new Error()
        resolve(body)
      } catch (e) {
        reject(new HttpError(400, 'Request is not valid JSON'))
      }
    })
    req.on('error', reject)
  })
}

function text (value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function ids (value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some(x => typeof x !== 'string' || !x)) throw new HttpError(400, 'Person IDs must be a list of text values')
  return [...new Set(value as string[])]
}

function serverUrl (value: unknown): string {
  const url = text(value).replace(/\/+$/, '').replace(/\/api$/, '')
  try {
    if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error()
  } catch (e) {
    throw new HttpError(400, 'Enter the Immich address as http://host:port')
  }
  return url
}

/** Write the config atomically: a temp file in the data directory renamed over the config file */
function save (pta: PersonToAlbum) {
  const target = pta.configFile
  const temp = target + '.tmp-' + process.pid
  try {
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(temp, JSON.stringify(pta.config, null, 2), { mode: 0o600 })
    renameSync(temp, target)
  } catch (e) {
    // Drop the unsaved change
    pta.initConfig()
    throw new HttpError(500, `Could not write ${target}. The data directory must be writable by UID 1000. (${(e as Error).message})`)
  }
}

/** The config as shown to the browser. API keys are never sent back. */
function state (pta: PersonToAlbum) {
  return {
    immichServer: pta.config.immichServer,
    schedule: pta.config.schedule,
    readOnly: !!process.env.CONFIG,
    loadError: pta.loadError,
    users: pta.config.users.map(user => ({
      name: user.name ?? '',
      keyHint: user.apiKey ? '…' + user.apiKey.slice(-4) : '',
      links: user.personLinks.map(link => ({
        ...link,
        personIds: link.personIds ?? (link.personId ? [link.personId] : [])
      }))
    })),
    sync: status
  }
}

/** Per-request SDK options, so that the web page never changes the API key that a running sync uses */
function sdk (server: string, apiKey: string) {
  return { baseUrl: server + '/api', headers: { 'x-api-key': apiKey }, signal: AbortSignal.timeout(30000) }
}

async function immich<T> (request: Promise<T>): Promise<T> {
  try {
    return await request
  } catch (e) {
    const error = e as { status?: number, data?: { message?: string }, message?: string }
    throw new HttpError(502, `Immich: ${error.data?.message ?? error.message}${error.status ? ` (${error.status})` : ''}`)
  }
}

async function testConnection (server: string, apiKey: string) {
  if (!await pingImmich(server)) throw new HttpError(502, `Cannot reach Immich at ${server}`)
  if (apiKey) {
    await immich(getAllPeople({ size: 1 }, sdk(server, apiKey)))
    await immich(getAllAlbums({}, sdk(server, apiKey)))
  }
}

async function listPeople (server: string, apiKey: string) {
  const people: { id: string, name: string }[] = []
  for (let page = 1; page <= 100; page++) {
    const result = await immich(getAllPeople({ page, size: 500 }, sdk(server, apiKey)))
    people.push(...(result.people ?? []).map(x => ({ id: x.id, name: x.name })))
    if (!result.hasNextPage) break
  }
  return people
}

function linkFrom (pta: PersonToAlbum, body: Body): LinkConfig {
  const input = {
    description: text(body.description) || undefined,
    albumId: text(body.albumId),
    personIds: ids(body.personIds),
    logic: (body.logic === 'AND' || body.logic === 'OR' ? body.logic : undefined) as Logic | undefined,
    excludePersonIds: ids(body.excludePersonIds),
    noOtherPeople: body.noOtherPeople === true,
    removeUnmatched: body.removeUnmatched === true
  }
  try {
    return pta.normaliseLink(input)
  } catch (e) {
    throw new HttpError(400, (e as Error).message)
  }
}

function userAt (pta: PersonToAlbum, index: string): User {
  const user = pta.config.users[Number(index)]
  if (!user) throw new HttpError(404, 'No such user')
  return user
}

export async function handleApi (pta: PersonToAlbum, req: http.IncomingMessage, res: http.ServerResponse, url: string) {
  const method = req.method ?? 'GET'
  const parts = url.split('/').slice(2) // after "/api"
  const [first, index, kind, item, last] = parts
  const route = `${method} ${parts.map((x, i) => (i === 1 || i === 3) ? ':' : x).join('/')}`

  // A custom header cannot be sent cross-site without CORS approval, which blocks forged requests
  if (method !== 'GET') {
    if (req.headers['x-requested-with'] !== 'person-to-album') throw new HttpError(403, 'Missing X-Requested-With header')
  }

  if (route === 'GET state') return sendJson(res, 200, state(pta))
  if (route === 'POST sync') {
    runSync(pta)
    return sendJson(res, 202, state(pta))
  }
  if (route === 'POST test') {
    const body = await readBody(req)
    if (body.user !== undefined) {
      // A saved key is only ever sent to the saved server
      await testConnection(serverUrl(pta.config.immichServer), userAt(pta, String(body.user)).apiKey)
    } else {
      await testConnection(serverUrl(body.immichServer), text(body.apiKey))
    }
    return sendJson(res, 200, { status: 'ok' })
  }

  if (first === 'users' && method === 'GET') {
    const user = userAt(pta, index)
    const server = serverUrl(pta.config.immichServer)
    if (route === 'GET users/:/people') return sendJson(res, 200, { people: await listPeople(server, user.apiKey) })
    if (route === 'GET users/:/albums') {
      const albums = await immich(getAllAlbums({}, sdk(server, user.apiKey)))
      return sendJson(res, 200, { albums: albums.map(x => ({ id: x.id, name: x.albumName })) })
    }
    if (kind === 'people' && last === 'thumbnail' && parts.length === 5) {
      const blob = await immich(getPersonThumbnail({ id: item }, sdk(server, user.apiKey)))
      res.writeHead(200, { 'Content-Type': blob.type || 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' })
      return res.end(Buffer.from(await blob.arrayBuffer()))
    }
  }

  const writes = ['PUT settings', 'POST users', 'PUT users/:', 'DELETE users/:', 'POST users/:/links', 'PUT users/:/links/:', 'DELETE users/:/links/:']
  if (!writes.includes(route)) throw new HttpError(404, 'Not found')
  if (process.env.CONFIG) throw new HttpError(409, 'CONFIG is set, so the config file is not used: unset CONFIG to make changes here')
  const body = method === 'DELETE' ? {} as Body : await readBody(req)
  if (pta.loadError) throw new HttpError(409, pta.loadError + '. Fix the file before making changes here.')

  if (route === 'PUT settings') {
    const immichServer = serverUrl(body.immichServer)
    const schedule = text(body.schedule)
    if (!cron.validate(schedule)) throw new HttpError(400, 'The schedule is not a valid cron expression')
    Object.assign(pta.config, { immichServer, schedule })
    save(pta)
    reschedule(pta)
  } else if (route === 'POST users') {
    const apiKey = text(body.apiKey)
    if (!apiKey) throw new HttpError(400, 'Enter an API key')
    pta.config.users.push({ name: text(body.name), apiKey, personLinks: [] })
    save(pta)
  } else {
    const user = userAt(pta, index)
    if (route === 'PUT users/:') {
      user.name = text(body.name)
      // A blank key keeps the saved one
      user.apiKey = text(body.apiKey) || user.apiKey
    } else if (route === 'DELETE users/:') {
      pta.config.users.splice(Number(index), 1)
    } else if (route === 'POST users/:/links') {
      user.personLinks.push(linkFrom(pta, body))
    } else {
      if (!user.personLinks[Number(item)]) throw new HttpError(404, 'No such rule')
      if (method === 'DELETE') user.personLinks.splice(Number(item), 1)
      else user.personLinks[Number(item)] = linkFrom(pta, body)
    }
    save(pta)
  }
  return sendJson(res, 200, state(pta))
}
