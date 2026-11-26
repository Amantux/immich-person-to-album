import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { PersonToAlbum } from './function'
import { Link } from './types'

describe('config schema validation', () => {
  let personToAlbum: PersonToAlbum

  beforeEach(() => {
    process.env.CONFIG = JSON.stringify({
      immichServer: 'http://127.0.0.1:2283',
      schedule: '*/30 * * * *',
      users: [
        {
          apiKey: 'some-api-key',
          personLinks: [
            {
              description: 'Joe and Anna together',
              albumId: 'some-album-id',
              personIds: ['some-person-id-1', 'some-person-id-2'],
              logic: 'AND'
            }
          ]
        }
      ]
    })
    personToAlbum = new PersonToAlbum()
  })

  afterEach(() => {
    delete process.env.CONFIG
  })

  describe('a valid config', () => {
    it('passes validation and applies the defaults', () => {
      const link: Link = personToAlbum.normaliseLink({
        description: 'Joe and Anna together',
        albumId: 'some-album-id',
        personIds: ['some-person-id-1', 'some-person-id-2'],
        logic: 'AND'
      })

      expect(link).toEqual({
        description: 'Joe and Anna together',
        albumId: 'some-album-id',
        personIds: ['some-person-id-1', 'some-person-id-2'],
        logic: 'AND',
        excludePersonIds: [],
        noOtherPeople: false,
        removeUnmatched: false
      })
    })
  })

  describe('an invalid config', () => {
    it('fails with a clear error when albumId is missing', () => {
      const config: any = { personIds: ['some-person-id-1'] }
      expect(() => personToAlbum.normaliseLink(config)).toThrow('Invalid link: albumId is missing')
    })

    it('fails with a clear error when personIds is empty', () => {
      const config: any = { albumId: 'some-album-id' }
      expect(() => personToAlbum.normaliseLink(config)).toThrow('Invalid link: personIds is empty')
    })

    it('fails with a clear error when logic is not AND or OR', () => {
      expect(() => personToAlbum.normaliseLink({
        albumId: 'some-album-id',
        personIds: ['some-person-id-1'],
        logic: 'NOT' as any
      })).toThrow('Invalid link: set logic to AND or OR')
    })

    it('fails with a clear error when a person is both added and excluded', () => {
      expect(() => personToAlbum.normaliseLink({
        albumId: 'some-album-id',
        personIds: ['some-person-id-1'],
        excludePersonIds: ['some-person-id-1']
      })).toThrow('Invalid link: some-person-id-1 is in personIds and excludePersonIds')
    })
  })

  describe('unknown fields', () => {
    it('ignores unknown extra fields', () => {
      const link = personToAlbum.normaliseLink({
        albumId: 'some-album-id',
        personIds: ['some-person-id-1'],
        someUnknownField: 'ignored'
      } as any)
      expect(link.albumId).toBe('some-album-id')
    })
  })
})
