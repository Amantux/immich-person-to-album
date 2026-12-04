import { init } from '@immich/sdk'
import cron, { ScheduledTask } from 'node-cron'
import { PersonToAlbum, DEFAULT_SCHEDULE } from './function'
import { Config } from './types'

export interface SyncStatus {
  running: boolean
  lastStarted?: string
  lastFinished?: string
  errors: string[]
}

export const status: SyncStatus = { running: false, errors: [] }

let queued = false
let task: ScheduledTask | undefined

export async function pingImmich (server: string): Promise<boolean> {
  try {
    const response = await fetch(server + '/api/server/ping', { signal: AbortSignal.timeout(10000) })
    return (await response.json()).res === 'pong'
  } catch (e) {
    return false
  }
}

async function syncOnce (pta: PersonToAlbum) {
  // Pick up hand edits to the file, then work on a copy so that edits during the run do not affect it
  pta.initConfig()
  if (pta.loadError) {
    status.errors.push(pta.loadError)
    return
  }
  const config: Config = JSON.parse(JSON.stringify(pta.config))
  if (!config.immichServer || !config.users.length) {
    console.log('Nothing to sync yet: set up the Immich server and an API key.')
    return
  }
  if (!await pingImmich(config.immichServer)) {
    const message = `Unable to ping Immich API on ${config.immichServer}/api/server/ping`
    console.log(message)
    status.errors.push(message)
    return
  }
  const fail = (what: string, e: unknown) => {
    console.log(e)
    status.errors.push(`${what}: ${(e as Error).message ?? e}`)
  }
  for (const [index, user] of config.users.entries()) {
    // Init Immich SDK with the specified API key
    init({ baseUrl: config.immichServer + '/api', apiKey: user.apiKey })
    const name = user.name || `User ${index + 1}`
    for (const [number, link] of user.personLinks.entries()) {
      try {
        await pta.processLink(link)
      } catch (e) {
        fail(`${name}, ${link.description || `rule ${number + 1}`}`, e)
      }
    }
    // Remove the assets that no longer match, for the links that ask for it
    try {
      await pta.removeUnmatched(user.personLinks)
    } catch (e) {
      fail(`${name}, removing unmatched photos`, e)
    }
  }
}

/** Run a sync. A request made during a run queues exactly one more run. */
export async function runSync (pta: PersonToAlbum) {
  if (status.running) {
    queued = true
    return
  }
  status.running = true
  try {
    do {
      queued = false
      status.errors = []
      status.lastStarted = new Date().toISOString()
      console.log(status.lastStarted)
      await syncOnce(pta)
      status.lastFinished = new Date().toISOString()
    } while (queued)
  } catch (e) {
    console.log(e)
    status.errors.push(String(e))
  } finally {
    status.running = false
    console.log('Waiting for next scheduled task...')
  }
}

/** (Re)start the schedule from the current config */
export function reschedule (pta: PersonToAlbum) {
  task?.stop()
  let schedule = pta.config.schedule || DEFAULT_SCHEDULE
  if (!cron.validate(schedule)) {
    console.log(`Invalid schedule "${schedule}", using ${DEFAULT_SCHEDULE}`)
    schedule = DEFAULT_SCHEDULE
  }
  task = cron.schedule(schedule, () => { runSync(pta) })
}
