import { getBasePath } from './basePath'

/**
 * Universal image URL resolver.
 *
 * Handles two kinds of input:
 *
 * 1) **Payload API media URL**
 *    e.g. `http://localhost:3000/telemed-dev/api/media/file/photo.jpg`
 *    → strips `/api/media/file` segment → `http://localhost:3000/telemed-dev/media/photo.jpg`
 *
 * 2) **Local static asset**
 *    e.g. `/some-image.png`
 *    - On the client: returns the path as-is (browser resolves it relative to origin)
 *    - On the server: prepends `process.env.SERVER_URL` so fetch / SSR can reach it
 *
 * If `url` is falsy the provided `fallback` (or basePath + `/placeholder.svg`) is returned.
 */
export function resolveImageUrl(
  url: string | null | undefined,
  fallback?: string,
): string {
  if (!url) {
    return fallback ?? `${getBasePath()}/placeholder.svg`
  }

  // --- Payload API media URL ---
  // Pattern: /api/media/file/<filename> (without basePath)
  // Need to prepend basePath if not already present
  const payloadMediaRegex = /\/api\/media\/file\//
  if (payloadMediaRegex.test(url)) {
    const base = getBasePath()
    // If URL already has basePath, return as-is
    if (base && url.startsWith(base)) {
      return url
    }
    // Prepend basePath
    return `${base}${url}`
  }

  // --- Local static asset (starts with `/`) ---
  if (url.startsWith('/')) {
    const base = getBasePath() // e.g. "/telemed-dev" or ""

    // If the URL already starts with basePath, don't double-prefix
    if (base && url.startsWith(base)) {
      const isServer = typeof window === 'undefined'
      if (isServer) {
        const serverUrl = (process.env.SERVER_URL || 'http://localhost:3000').replace(
          /\/$/,
          '',
        )
        return `${serverUrl}${url}`
      }
      return url
    }

    const prefixedUrl = `${base}${url}` // e.g. "/telemed-dev/images/logo.jpg"

    const isServer = typeof window === 'undefined'
    if (isServer) {
      const serverUrl = (process.env.SERVER_URL || 'http://localhost:3000').replace(
        /\/$/,
        '',
      )
      return `${serverUrl}${url}`
    }
    // Client-side: return with basePath prefix so the browser resolves correctly
    return prefixedUrl
  }

  // Anything else (full external URL, blob:, data:, etc.) — pass through
  return getBasePath() + url
}
