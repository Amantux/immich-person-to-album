/**
 * Fixture person data for the person-to-album matching tests.
 */
export interface PersonFixture {
  id: string
  name: string
}

export const personFixtures: PersonFixture[] = [
  { id: 'p-joe', name: 'Joe' },
  { id: 'p-anna', name: 'Anna' },
  { id: 'p-maria', name: 'Maria' },
  { id: 'p-eli', name: 'Eli' },
]

/**
 * Person IDs that are excluded from being added to an album.
 */
export const excludedPersonIds: string[] = ['p-maria']

/**
 * Person IDs that have no assets in Immich, for example after a merge or a face recognition reset.
 */
export const unmatchedPersonIds: string[] = ['p-eli']

/**
 * The person IDs that the main person-album link allows.
 */
export const allowedPersonIds: string[] = ['p-joe', 'p-anna']

export function personFixtureById (id: string): PersonFixture {
  const person = personFixtures.find(p => p.id === id)
  if (!person) throw new Error(`Unknown person fixture: ${id}`)
  return person
}

/**
 * Fixture asset data: an asset that contains the given people.
 */
export interface AssetFixture {
  id: string
  ownerId: string
  peopleIds: string[]
}

export const assetFixtures: AssetFixture[] = [
  { id: 'asset-1', ownerId: 'user-1', peopleIds: ['p-joe', 'p-anna'] },
  { id: 'asset-2', ownerId: 'user-1', peopleIds: ['p-joe'] },
  { id: 'asset-3', ownerId: 'user-1', peopleIds: ['p-maria'] },
  { id: 'asset-4', ownerId: 'user-1', peopleIds: ['p-eli', 'p-joe'] },
  { id: 'asset-5', ownerId: 'user-1', peopleIds: [] },
]

export function assetFixtureById (id: string): AssetFixture {
  const asset = assetFixtures.find(a => a.id === id)
  if (!asset) throw new Error(`Unknown asset fixture: ${id}`)
  return asset
}
