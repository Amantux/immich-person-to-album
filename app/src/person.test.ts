import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@immich/sdk', () => ({
  addAssetsToAlbum: vi.fn(),
  getMyUser: vi.fn(),
  removeAssetFromAlbum: vi.fn(),
  searchAssets: vi.fn(),
}))

import { addAssetsToAlbum, getMyUser, removeAssetFromAlbum, searchAssets } from '@immich/sdk'
import { PersonToAlbum } from './function'
import { Link, LinkConfig } from './types'
import { AssetResponseDto, SearchResponseDto } from '@immich/sdk'
import {
  allowedPersonIds,
  assetFixtureById,
  excludedPersonIds,
  unmatchedPersonIds,
} from '../tests/fixtures/persons'

const userId = 'user-1'
const albumId = 'album-1'

function searchResponse (items: AssetResponseDto[]): SearchResponseDto {
  return {
    albums: { items: [], total: 0, count: 0, facets: [] },
    assets: { items, nextCursor: null, nextPage: null, count: items.length, facets: [], total: items.length },
  }
}

function assetResponse (fixtureId: string): AssetResponseDto {
  const fixture = assetFixtureById(fixtureId)
  const asset = {
    id: fixture.id,
    ownerId: fixture.ownerId,
    people: fixture.peopleIds.map(personId => ({
      id: personId,
      name: personId,
      isHidden: false,
      birthDate: null,
    })),
    checksum: '',
    createdAt: '',
    duration: 0,
    fileCreatedAt: '',
    fileModifiedAt: '',
    hasMetadata: false,
    height: null,
    isArchived: false,
    isEdited: false,
    isFavorite: false,
    isOffline: false,
    isTrashed: false,
    localDateTime: '',
    originalFileName: '',
    thumbhash: null,
    type: 'IMAGE',
    updatedAt: '',
    visibility: 'timeline',
    width: null,
  }
  return asset as unknown as AssetResponseDto
}

describe('person matching', () => {
  let personToAlbum: PersonToAlbum

  beforeEach(() => {
    process.env.CONFIG = JSON.stringify({
      immichServer: 'http://127.0.0.1:2283',
      schedule: '*/30 * * * *',
      users: [],
    })
    vi.mocked(getMyUser).mockReset()
    vi.mocked(searchAssets).mockReset()
    vi.mocked(addAssetsToAlbum).mockReset()
    vi.mocked(removeAssetFromAlbum).mockReset()
    personToAlbum = new PersonToAlbum()
  })

  afterEach(() => {
    delete process.env.CONFIG
  })

  describe('normaliseLink', () => {
    it('keeps an AND link with all of its people', () => {
      const link = personToAlbum.normaliseLink({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'AND',
      })

      expect(link.logic).toBe('AND')
      expect(link.personIds).toEqual(allowedPersonIds)
      expect(link.excludePersonIds).toEqual([])
      expect(link.noOtherPeople).toBe(false)
      expect(link.removeUnmatched).toBe(false)
    })

    it('keeps an OR link with any of its people', () => {
      const link = personToAlbum.normaliseLink({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'OR',
      })

      expect(link.logic).toBe('OR')
      expect(link.personIds).toEqual(allowedPersonIds)
    })
  })

  describe('processLink', () => {
    it('searches for assets that contain all of the people of an AND group', async () => {
      vi.mocked(searchAssets).mockResolvedValue(searchResponse([assetResponse('asset-1')]))
      await personToAlbum.processLink({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'AND',
      })

      expect(vi.mocked(searchAssets)).toHaveBeenCalledWith({
        metadataSearchDto: {
          filter: { personIds: { all: allowedPersonIds }, albumIds: { none: [albumId] } },
          withPeople: undefined,
          size: 1000,
          cursor: undefined,
        },
      })
      expect(vi.mocked(addAssetsToAlbum)).toHaveBeenCalledWith({
        id: albumId,
        bulkIdsDto: { ids: ['asset-1'] },
      })
    })

    it('searches for assets that contain any of the people of an OR group', async () => {
      vi.mocked(searchAssets).mockResolvedValue(searchResponse([assetResponse('asset-2')]))
      await personToAlbum.processLink({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'OR',
      })

      expect(vi.mocked(searchAssets)).toHaveBeenCalledWith({
        metadataSearchDto: {
          filter: { personIds: { any: allowedPersonIds }, albumIds: { none: [albumId] } },
          withPeople: undefined,
          size: 1000,
          cursor: undefined,
        },
      })
      expect(vi.mocked(addAssetsToAlbum)).toHaveBeenCalledWith({
        id: albumId,
        bulkIdsDto: { ids: ['asset-2'] },
      })
    })

    it('excludes people from the person search', async () => {
      vi.mocked(searchAssets).mockResolvedValue(searchResponse([assetResponse('asset-1')]))
      await personToAlbum.processLink({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'OR',
        excludePersonIds: excludedPersonIds,
      })

      expect(vi.mocked(searchAssets)).toHaveBeenCalledWith({
        metadataSearchDto: {
          filter: { personIds: { any: allowedPersonIds, none: excludedPersonIds }, albumIds: { none: [albumId] } },
          withPeople: undefined,
          size: 1000,
          cursor: undefined,
        },
      })
      expect(vi.mocked(addAssetsToAlbum)).toHaveBeenCalledWith({
        id: albumId,
        bulkIdsDto: { ids: ['asset-1'] },
      })
    })
  })

  describe('noOtherPeople', () => {
    const link: Link = {
      albumId: 'album-1',
      personIds: allowedPersonIds,
      logic: 'AND',
      excludePersonIds: [],
      noOtherPeople: true,
      removeUnmatched: false,
    }

    it('keeps assets that only contain people in the link', () => {
      const assets = personToAlbum.applyNoOtherPeople(link, [assetResponse('asset-1')])

      expect(assets.map(a => a.id)).toEqual(['asset-1'])
    })

    it('skips assets that contain a person who is not in the link', () => {
      const assets = personToAlbum.applyNoOtherPeople(link, [assetResponse('asset-3')])

      expect(assets).toEqual([])
    })

    it('fails when Immich returns an asset without any people', () => {
      expect(() => personToAlbum.applyNoOtherPeople(link, [assetResponse('asset-5')])).toThrow(
        'Immich returned no people for asset asset-5'
      )
    })
  })

  describe('unmatchedBranches', () => {
    it('returns one branch per missing person for an AND link', () => {
      const branches = personToAlbum.unmatchedBranches({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'AND',
        excludePersonIds: [],
        noOtherPeople: false,
        removeUnmatched: false,
      })

      expect(branches).toEqual([
        { personIds: { none: ['p-joe'] } },
        { personIds: { none: ['p-anna'] } },
      ])
    })

    it('returns a single branch that excludes an entire OR group', () => {
      const branches = personToAlbum.unmatchedBranches({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'OR',
        excludePersonIds: [],
        noOtherPeople: false,
        removeUnmatched: false,
      })

      expect(branches).toEqual([{ personIds: { none: allowedPersonIds } }])
    })

    it('adds a branch for excluded people', () => {
      const branches = personToAlbum.unmatchedBranches({
        albumId: 'album-1',
        personIds: allowedPersonIds,
        logic: 'OR',
        excludePersonIds: excludedPersonIds,
        noOtherPeople: false,
        removeUnmatched: false,
      })

      expect(branches).toEqual([
        { personIds: { none: allowedPersonIds } },
        { personIds: { any: excludedPersonIds } },
      ])
    })
  })

  describe('removeUnmatched', () => {
    it('skips an album when one of its people has no assets', async () => {
      vi.mocked(getMyUser).mockResolvedValue({ id: userId } as never)
      vi.mocked(searchAssets).mockResolvedValue(searchResponse([]))

      await personToAlbum.removeUnmatched([
        {
          albumId: 'album-1',
          personIds: [...allowedPersonIds, ...unmatchedPersonIds],
          logic: 'AND',
          removeUnmatched: true,
        },
      ])

      expect(vi.mocked(removeAssetFromAlbum)).not.toHaveBeenCalled()
    })

    it('removes the assets of an album that no longer match', async () => {
      vi.mocked(getMyUser).mockResolvedValue({ id: userId } as never)
      vi.mocked(searchAssets)
        .mockResolvedValueOnce(searchResponse([assetResponse('asset-1')]))
        .mockResolvedValueOnce(searchResponse([assetResponse('asset-1')]))
        .mockResolvedValueOnce(searchResponse([assetResponse('asset-3')]))

      await personToAlbum.removeUnmatched([
        {
          albumId: 'album-1',
          personIds: allowedPersonIds,
          logic: 'AND',
          removeUnmatched: true,
        },
      ])

      expect(vi.mocked(removeAssetFromAlbum)).toHaveBeenCalledWith({
        id: 'album-1',
        bulkIdsDto: { ids: ['asset-3'] },
      })
    })
  })
})
