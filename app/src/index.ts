import http from 'http'
import path from 'path'
import { existsSync, readFileSync, statSync } from 'fs'
import { PersonToAlbum } from './function'
import { handleApi, HttpError, sendJson } from './api'
import { passwordMatches } from './auth'
import { reschedule, runSync } from './sync'

const PORT = Number(process.env.PORT) || 3000
const STATIC_DIR = path.resolve(process.cwd(), 'static')

const MIME_TYPES: { [extension: string]: string } = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
}

let instance: PersonToAlbum | undefined

/** The app config is read on first use, not at import time */
function app () {
  return (instance = instance ?? new PersonToAlbum())
}

function serveStatic (res: http.ServerResponse, url: string) {
  const pathname = decodeURIComponent(url)
  const filePath = path.join(STATIC_DIR, pathname.replace(/^\/+/, ''))
  if (filePath !== STATIC_DIR && !filePath.startsWith(STATIC_DIR + path.sep)) {
    return sendJson(res, 403, { status: 'forbidden' })
  }
  let finalPath = filePath
  if (existsSync(finalPath) && statSync(finalPath).isDirectory()) {
    finalPath = path.join(finalPath, 'index.html')
  }
  if (!existsSync(finalPath) || !statSync(finalPath).isFile()) {
    return sendJson(res, 404, { status: 'not_found', path: pathname })
  }
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(finalPath).toLowerCase()] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'"
  })
  res.end(readFileSync(finalPath))
}

async function handle (req: http.IncomingMessage, res: http.ServerResponse) {
  const url = (req.url || '/').split('?')[0]
  if (req.method === 'GET' && url === '/health') return sendJson(res, 200, { status: 'ok' })

  const password = process.env.UI_PASSWORD
  if (!password) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
    return res.end('The setup page is turned off. Set the UI_PASSWORD environment variable and restart the container.\n')
  }
  if (!passwordMatches(req, password)) {
    // Slow down password guessing
    if (req.headers.authorization) await new Promise(resolve => setTimeout(resolve, 500))
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Immich Person to Album", charset="UTF-8"' })
    return res.end('Password required\n')
  }
  if (url.startsWith('/api/')) return handleApi(app(), req, res, url)
  serveStatic(res, url)
}

// Start the HTTP listener that serves the web UI and the health check, in this same process
export const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    if (!(e instanceof HttpError)) console.log(e)
    if (res.headersSent) return res.end()
    sendJson(res, e instanceof HttpError ? e.status : 500, { status: 'error', error: e instanceof HttpError ? e.message : 'Internal error' })
  })
})

// Start the listener and run the sync loop when this module starts the app itself,
// but not when it is imported by the tests
if (process.env.VITEST === undefined) {
  // Send the correct process error code for any uncaught exceptions
  // so that Docker can gracefully restart the container
  process.on('uncaughtException', (err) => {
    console.error('There was an uncaught error', err)
    process.exit(1)
  })
  process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason)
    process.exit(1)
  })
  process.on('SIGTERM', () => {
    console.log('Received SIGTERM. Gracefully shutting down...')
    process.exit(0)
  })

  server.listen(PORT, () => {
    console.log(`HTTP server listening on port ${PORT}`)
    if (!process.env.UI_PASSWORD) console.log('UI_PASSWORD is not set, so the setup page is turned off.')
  })

  // Run on startup, then on the schedule
  reschedule(app())
  runSync(app())
}
