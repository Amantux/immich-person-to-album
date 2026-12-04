import { createHash, timingSafeEqual } from 'crypto'
import http from 'http'

const digest = (value: string) => createHash('sha256').update(value).digest()

/** HTTP Basic authentication against UI_PASSWORD. Any user name is accepted. */
export function passwordMatches (req: http.IncomingMessage, password: string): boolean {
  const [scheme, encoded] = (req.headers.authorization ?? '').split(' ')
  if (scheme !== 'Basic' || !encoded) return false
  const decoded = Buffer.from(encoded, 'base64').toString('utf8')
  const given = decoded.slice(decoded.indexOf(':') + 1)
  return timingSafeEqual(digest(given), digest(password))
}
