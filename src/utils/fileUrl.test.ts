import { describe, it, expect } from 'vitest'
import { avatarUrl, pictureUrl } from './fileUrl'

describe('thumbnail urls', () => {
  it('asks Directus for a 2x square crop of the avatar size', () => {
    expect(avatarUrl('abc', 32)).toMatch(/\/assets\/abc\?width=64&height=64&fit=cover$/)
  })
  it('caps a picture by width without cropping it', () => {
    expect(pictureUrl('abc', 480)).toMatch(/\/assets\/abc\?width=960&fit=inside$/)
  })
})
