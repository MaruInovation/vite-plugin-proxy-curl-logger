export type HeaderValue = string | number | string[] | undefined

const maxBodyLogLength = 100 * 1024

function escapeBash(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function normalizeHeaderValue(value: HeaderValue) {
  if (value === undefined) {
    return []
  }

  return Array.isArray(value) ? value : [String(value)]
}

function isTextBody(headers: Record<string, HeaderValue>) {
  const contentType = normalizeHeaderValue(headers['content-type'] || headers['Content-Type'])
    .join(';')
    .toLowerCase()

  return (
    !contentType ||
    contentType.includes('json') ||
    contentType.includes('text') ||
    contentType.includes('xml') ||
    contentType.includes('x-www-form-urlencoded')
  )
}

function getHeaderEntries(headers: Record<string, HeaderValue>) {
  return Object.entries(headers)
    .filter(([key, value]) => key.toLowerCase() !== 'host' && value !== undefined)
    .flatMap(([key, value]) => normalizeHeaderValue(value).map((item) => [key, item] as const))
}

export function createCurlCommand(options: {
  method?: string
  url: string
  headers?: Record<string, HeaderValue>
  body?: Buffer
}) {
  const method = (options.method || 'GET').toUpperCase()
  const headers = options.headers || {}
  const lines = [`curl ${escapeBash(options.url)}`]

  if (!['GET', 'HEAD'].includes(method)) {
    lines.push(`  -X ${escapeBash(method)}`)
  }

  getHeaderEntries(headers).forEach(([key, value]) => {
    lines.push(`  -H ${escapeBash(`${key}: ${value}`)}`)
  })

  if (options.body?.length) {
    if (options.body.length > maxBodyLogLength || !isTextBody(headers)) {
      lines.push(`  --data-raw ${escapeBash(`[body omitted: ${options.body.length} bytes]`)}`)
    } else {
      lines.push(`  --data-raw ${escapeBash(options.body.toString('utf8'))}`)
    }
  }

  return lines.join(' \\\n')
}

export function getProxyHeaders(proxyReq: any) {
  if (typeof proxyReq.getHeaders === 'function') {
    return proxyReq.getHeaders() as Record<string, HeaderValue>
  }

  return {}
}
