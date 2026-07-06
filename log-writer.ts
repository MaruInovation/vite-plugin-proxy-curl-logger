import { appendFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

export interface RequestLogMeta {
  curl: string
  fileName: string
  label?: string
  startedAt: number
}

const maxResponseBodyLogLength = 200 * 1024
const defaultLogFileName = 'backend-request-curl.log'

export function writeProxyLog(logFileName: string, content: string, logDir = '.log') {
  const dir = resolve(process.cwd(), logDir)
  mkdirSync(dir, { recursive: true })
  appendFileSync(resolve(dir, logFileName), `${content}\n\n\n\n`, 'utf8')
}

function formatDateTimeForFile(date: Date) {
  return formatDateTime(date).replace(/[: ]/g, '-')
}

export function createLogFileName(path: string, date = new Date()) {
  const normalizedPath = path
    .replace(/^\/+/, '')
    .replace(/[?#].*$/, '')
    .replace(/\*/g, 'dynamic')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')

  return `${normalizedPath}_${formatDateTimeForFile(date)}.log`
}

export function getLogFileName(
  logFileName: string | ((data: { sourcePath: string; targetUrl: string }) => string) | undefined,
  data: { sourcePath: string; targetUrl: string },
  matchedLogFileName: string | false,
) {
  if (typeof logFileName === 'function') {
    return logFileName(data)
  }

  if (logFileName) {
    return logFileName.endsWith('.log') ? logFileName : `${logFileName}.log`
  }

  return matchedLogFileName || defaultLogFileName
}

function getResponseHeaderValue(headers: Record<string, any>, key: string) {
  const value = headers[key] || headers[key.toLowerCase()]
  return Array.isArray(value) ? value.join(', ') : value
}

function isTextResponse(headers: Record<string, any>) {
  const contentType = `${getResponseHeaderValue(headers, 'content-type') || ''}`.toLowerCase()
  const contentEncoding =
    `${getResponseHeaderValue(headers, 'content-encoding') || ''}`.toLowerCase()

  if (contentEncoding && contentEncoding !== 'identity') {
    return false
  }

  return (
    contentType.includes('json') ||
    contentType.includes('text') ||
    contentType.includes('xml') ||
    contentType.includes('javascript') ||
    contentType.includes('x-www-form-urlencoded')
  )
}

function formatCommentBlock(title: string, value: unknown) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)

  return [`# ${title}`, ...text.split(/\r?\n/).map((line) => `# ${line}`)].join('\n')
}

function formatResponseBody(headers: Record<string, any>, body: Buffer) {
  if (!body.length) {
    return '# body: <empty>'
  }

  if (body.length > maxResponseBodyLogLength || !isTextResponse(headers)) {
    return `# body: <omitted ${body.length} bytes>`
  }

  const bodyText = body.toString('utf8')

  try {
    return formatCommentBlock('body', JSON.parse(bodyText))
  } catch {
    return formatCommentBlock('body', bodyText)
  }
}

export function formatResponseLog(
  meta: RequestLogMeta,
  response: {
    statusCode?: number
    headers?: Record<string, any>
    body?: Buffer
    error?: string
  },
) {
  const duration = Date.now() - meta.startedAt
  const lines = [
    meta.curl,
    `# ${formatDateTime(new Date(meta.startedAt))} backend-request${meta.label ? `:${meta.label}` : ''}`,
    '# response',
    `# status: ${response.statusCode ?? 'error'}`,
    `# duration: ${duration}ms`,
  ]

  if (response.error) {
    lines.push(`# error: ${response.error}`)
  }

  if (response.headers) {
    lines.push(formatCommentBlock('headers', response.headers))
  }

  if (response.body) {
    lines.push(formatResponseBody(response.headers || {}, response.body))
  }

  return lines.join('\n')
}

export function formatRequestLog(meta: RequestLogMeta) {
  return `${meta.curl}\n# ${formatDateTime(new Date(meta.startedAt))} backend-request${
    meta.label ? `:${meta.label}` : ''
  }`
}

function formatDateTime(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
