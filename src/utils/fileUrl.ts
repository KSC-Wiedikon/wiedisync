import { assetUrl } from '../lib/api'

/**
 * Get a Directus asset URL. The collection/recordId params are kept
 * for backward compat but only fileId is needed.
 */
export function getFileUrl(_collection: string, _recordId: string, fileId: string): string {
  return assetUrl(fileId)
}

/**
 * Square avatar thumbnail for a photo shown at `cssPx` px. Member photos are phone
 * uploads (avg 612 KB on prod), so a 32 px roster avatar must not download the
 * original. Asks Directus for 2x the size (retina), cropped to cover.
 */
export function avatarUrl(fileId: string, cssPx: number): string {
  const px = Math.round(cssPx * 2)
  return assetUrl(fileId, `width=${px}&height=${px}&fit=cover`)
}

/**
 * Width-capped picture (team photos, avg 697 KB, max 5.4 MB). Not cropped, so the
 * stored focus point / zoom (`team_picture_pos`) still applies to the same image.
 */
export function pictureUrl(fileId: string, maxCssWidth: number): string {
  return assetUrl(fileId, `width=${Math.round(maxCssWidth * 2)}&fit=inside`)
}
