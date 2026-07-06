import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface ApiPatternOptions {
  matchQuery?: boolean
  dynamicSegments?: string[]
  apiDir?: string
}

const defaultDynamicSegments = ['default']
let cachedProjectApiPatterns: string[] | undefined

function getParsedPath(url: string, matchQuery = false) {
  try {
    const parsedUrl = new URL(url, 'http://localhost')
    return `${parsedUrl.pathname}${matchQuery ? parsedUrl.search : ''}`
  } catch {
    return matchQuery ? url : url.split(/[?#]/)[0]
  }
}

function normalizePath(path: string, matchQuery = false) {
  return getParsedPath(path, matchQuery).replace(/\/+$/, '')
}

function removeDevApiPrefix(path: string) {
  return normalizePath(path).replace(/^\/+(admin|chat)\/api(?=\/|$)/, '')
}

function isDynamicPathSegment(segment: string, dynamicSegments = defaultDynamicSegments) {
  const dynamicSegmentKeys = new Set(dynamicSegments)

  return (
    segment === '*' ||
    dynamicSegmentKeys.has(segment) ||
    /^\d+$/.test(segment) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
    /^[0-9a-f]{24,}$/i.test(segment) ||
    /^[a-z0-9_-]{32,}$/i.test(segment)
  )
}

function normalizeApiPattern(path: string) {
  const normalizedPath = removeDevApiPrefix(path)

  return normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`
}

export function getProjectApiPath(
  url: string,
  matchQuery = false,
  dynamicSegments = defaultDynamicSegments,
  projectApiPatterns = loadProjectApiPatterns(),
) {
  const parsedPath = normalizePath(url, matchQuery)
  const apiPath = normalizeApiPattern(parsedPath)
  const sourcePattern = findProjectApiPattern(apiPath, projectApiPatterns)

  if (sourcePattern) {
    return sourcePattern
  }

  const [pathname, query = ''] = parsedPath.split('?')
  const inferredPath = normalizeApiPattern(pathname)
    .split('/')
    .map((segment) => (isDynamicPathSegment(segment, dynamicSegments) ? '*' : segment))
    .join('/')

  return query ? `${inferredPath}?${query}` : inferredPath
}

export function replaceAdminApiWithChatApi(path: string) {
  return path.replace(/^\/admin\/api(?=\/|$)/, '/chat/api')
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function createPathPattern(path: string) {
  return new RegExp(`^${path.split('*').map(escapeRegExp).join('[^/?#]+')}$`)
}

function createApiPatternMatcher(path: string) {
  return createPathPattern(normalizeApiPattern(path))
}

function readFiles(dir: string): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    return []
  }

  return readdirSync(dir).flatMap((name) => {
    const filePath = join(dir, name)
    const stat = statSync(filePath)

    if (stat.isDirectory()) {
      return readFiles(filePath)
    }

    return /\.(ts|vue)$/.test(name) ? [filePath] : []
  })
}

function templateToApiPattern(template: string) {
  return normalizeApiPattern(
    template
      .replace(/\$\{\s*[^}]*prefix[^}]*\}/gi, '')
      .replace(/\$\{[^}]+\}/g, '*')
      .replace(/\/+/g, '/'),
  )
}

function extractProjectApiPatternsFromContent(content: string) {
  const patterns = new Set<string>()
  const templatePattern = /`([^`]*\$\{[^`]+}[^`]*)`/g
  const stringCallPattern =
    /\b(?:get|post|put|del|download|exportFile|exportExcel|postStream|fetch|requestJson)\s*\(\s*(['"])(.*?)\1/g

  for (const match of content.matchAll(templatePattern)) {
    patterns.add(templateToApiPattern(match[1]))
  }

  for (const match of content.matchAll(stringCallPattern)) {
    patterns.add(normalizeApiPattern(match[2]))
  }

  return [...patterns].filter((pattern) => pattern !== '/' && !pattern.includes('://'))
}

function loadProjectApiPatterns(apiDir = resolve(process.cwd(), 'src/api')) {
  if (apiDir === resolve(process.cwd(), 'src/api') && cachedProjectApiPatterns) {
    return cachedProjectApiPatterns
  }

  const patterns = readFiles(apiDir)
    .flatMap((filePath) => extractProjectApiPatternsFromContent(readFileSync(filePath, 'utf8')))
    .sort((a, b) => b.length - a.length)

  if (apiDir === resolve(process.cwd(), 'src/api')) {
    cachedProjectApiPatterns = patterns
  }

  return patterns
}

function findProjectApiPattern(path: string, projectApiPatterns: string[]) {
  return projectApiPatterns.find((pattern) => createApiPatternMatcher(pattern).test(path))
}

function createMonitorPatterns(
  urls: string[],
  options: ApiPatternOptions,
  projectApiPatterns: string[],
) {
  return urls.flatMap((url) => {
    const path = getProjectApiPath(
      url,
      options.matchQuery,
      options.dynamicSegments,
      projectApiPatterns,
    )

    return [path, replaceAdminApiWithChatApi(path)].map((item) => ({
      pattern: createPathPattern(item),
      logPath: path,
    }))
  })
}

export function createBackendRequestMatcher(urls: string | string[], options: ApiPatternOptions) {
  const matchQuery = options.matchQuery ?? false
  const projectApiPatterns = loadProjectApiPatterns(options.apiDir)
  const monitoredPatterns = createMonitorPatterns(
    Array.isArray(urls) ? urls : [urls],
    options,
    projectApiPatterns,
  )

  return (data: { sourcePath: string; targetUrl: string }) => {
    const sourcePath = normalizeApiPattern(normalizePath(data.sourcePath, matchQuery))
    const targetPath = normalizeApiPattern(normalizePath(data.targetUrl, matchQuery))
    const matched = monitoredPatterns.find(
      ({ pattern }) => pattern.test(sourcePath) || pattern.test(targetPath),
    )

    return matched?.logPath || false
  }
}
