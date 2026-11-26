import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import request from 'supertest'
import { AssetResponseDto, SearchResponseDto, addAssetsToAlbum, getMyUser, removeAssetFromAlbum, searchAssets } from '@immich/sdk'

vi.mock('@immich/sdk', () => ({
  addAssetsToAlbum: vi.fn(),
  getMyUser: vi.fn(),
  removeAssetFromAlbum: vi.fn(),
  searchAssets: vi.fn(),
}))

import { createApp } from '../src/app'
import { PersonToAlbum } from '../src/function'
import type { App } from '../src/app'
import { allowedPersonIds, assetFixtureById } from './fixtures/persons'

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

describe('POST /person-links', () => {
  let app: App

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
    app = createApp(new PersonToAlbum())
  })

  afterEach(() => {
    delete process.env.CONFIG
  })

  it('adds the assets that match a person link, and returns the added asset ids', async () => {
    vi.mocked(searchAssets).mockResolvedValue(searchResponse([assetResponse('asset-1')]))

    const res = await request(app).post('/person-links').send({
      albumId: 'album-1',
      personIds: allowedPersonIds,
      logic: 'AND',
    })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ added: ['asset-1'] })
    expect(vi.mocked(searchAssets)).toHaveBeenCalledWith({
      metadataSearchDto: {
        filter: { personIds: { all: allowedPersonIds }, albumIds: { none: ['album-1'] } },
        withPeople: undefined,
        size: 1000,
        cursor: undefined,
      },
    })
    expect(vi.mocked(addAssetsToAlbum)).toHaveBeenCalledWith({
      id: 'album-1',
      bulkIdsDto: { ids: ['asset-1'] },
    })
  })

  it('returns a validation error for a link without an album', async () => {
    const res = await request(app).post('/person-links').send({ personIds: allowedPersonIds })

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'Invalid link: albumId is missing' })
    expect(vi.mocked(addAssetsToAlbum)).not.toHaveBeenCalled()
  })

  it('adds only the assets that contain nobody outside the linked people', async () => {
    vi.mocked(searchAssets).mockResolvedValue(searchResponse([assetResponse('asset-1'), assetResponse('asset-3')]))

    const res = await request(app).post('/person-links').send({
      albumId: 'album-1',
      personIds: allowedPersonIds,
      logic: 'AND',
      noOtherPeople: true,
    })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ added: ['asset-1'] })
    expect(vi.mocked(searchAssets)).toHaveBeenCalledWith({
      metadataSearchDto: {
        filter: { personIds: { all: allowedPersonIds }, albumIds: { none: ['album-1'] } },
        withPeople: true,
        size: 1000,
        cursor: undefined,
      },
    })
    expect(vi.mocked(addAssetsToAlbum)).toHaveBeenCalledWith({
      id: 'album-1',
      bulkIdsDto: { ids: ['asset-1'] },
    })
  })
})
