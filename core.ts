import type { Plugin } from 'vite'
import { createCurlCommand, getProxyHeaders } from './curl'
import {
  createLogFileName,
  formatRequestLog,
  formatResponseLog,
  getLogFileName,
  type RequestLogMeta,
  writeProxyLog,
} from './log-writer'
import type { ApiPattern, MonitorConfig, ProxyCurlLoggerOptions } from './types'

// ==================== 内部工具 ====================

const requestLogMeta = new WeakMap<object, RequestLogMeta>()

function normalizeOrigin(origin: string) {
  return origin.replace(/\/+$/, '')
}

function getTargetUrl(target: string, path: string) {
  return new URL(path, `${normalizeOrigin(target)}/`).toString()
}

function normalizePathStr(path: string) {
  return path.replace(/\/+$/, '') || '/'
}

function stripOriginAndApiPrefix(url: string): string {
  let path = url
  try {
    const parsed = new URL(url)
    path = parsed.pathname + parsed.search
  } catch {
    // 不是完整 URL，直接使用
  }
  return path.replace(/^\/+(admin|chat)\/api(?=\/|$)/, '') || '/'
}

function normalizeDynamicSegments(path: string): string {
  return path
    .split('/')
    .map((segment) => {
      if (
        segment === '*' ||
        /^\d+$/.test(segment) ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
        /^[0-9a-f]{24,}$/i.test(segment) ||
        /^[a-z0-9_-]{32,}$/i.test(segment)
      ) {
        return '*'
      }
      return segment
    })
    .join('/')
}

function isMatch(sourcePath: string, monitorUrl: string, hasParser: boolean): boolean {
  const normalizedSource = normalizeDynamicSegments(
    normalizePathStr(stripOriginAndApiPrefix(sourcePath)),
  )
  const normalizedMonitor = normalizeDynamicSegments(
    normalizePathStr(stripOriginAndApiPrefix(monitorUrl)),
  )

  if (!hasParser) {
    return normalizedSource === normalizedMonitor
  }

  const pattern = normalizedMonitor.replace(/\*\*/g, '.*').replace(/\*/g, '[^/]+')
  return new RegExp(`^${pattern}$`).test(normalizedSource)
}

function isIntermediateHop(proxyChain: string[] | undefined, target: string): boolean {
  if (!proxyChain || proxyChain.length === 0) return false
  let targetOrigin: string
  try {
    targetOrigin = new URL(target).origin
  } catch {
    return false
  }
  return proxyChain.some((url) => {
    try {
      return new URL(url).origin === targetOrigin
    } catch {
      return target.startsWith(url)
    }
  })
}

// ==================== 挂载 curl logger 到 proxy ====================

function attachProxyCurlLogger(
  proxy: any,
  options: {
    target: string
    label?: string
    logFileName?: string | ((data: { sourcePath: string; targetUrl: string }) => string)
    shouldLog?: (data: { sourcePath: string; targetUrl: string }) => string | false
    logResponse?: boolean
    proxyChain?: string[]
    logDir?: string
  },
) {
  const { proxyChain, logDir } = options

  proxy.on('proxyReq', (proxyReq: any, req: any) => {
    const chunks: Buffer[] = []
    const originalWrite = proxyReq.write.bind(proxyReq)
    const originalEnd = proxyReq.end.bind(proxyReq)

    proxyReq.write = (chunk: any, ...args: any[]) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      return originalWrite(chunk, ...args)
    }

    proxyReq.end = (chunk: any, ...args: any[]) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      return originalEnd(chunk, ...args)
    }

    proxyReq.on('finish', () => {
      if (isIntermediateHop(proxyChain, options.target)) {
        return
      }

      const targetUrl = getTargetUrl(options.target, proxyReq.path || req.url || '/')
      const logData = { sourcePath: req.url || '/', targetUrl }
      const matchedLogPath = options.shouldLog ? options.shouldLog(logData) : false

      if (options.shouldLog && !matchedLogPath) {
        return
      }

      const curl = createCurlCommand({
        method: req.method,
        url: targetUrl,
        headers: getProxyHeaders(proxyReq),
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      })

      const meta: RequestLogMeta = {
        curl,
        fileName: getLogFileName(
          options.logFileName,
          logData,
          matchedLogPath ? createLogFileName(matchedLogPath) : false,
        ),
        label: options.label,
        startedAt: Date.now(),
      }

      if (options.logResponse === false) {
        const log = formatRequestLog(meta)
        writeProxyLog(meta.fileName, log, logDir)
        console.info(log)
        return
      }

      requestLogMeta.set(req, meta)
    })
  })

  proxy.on('proxyRes', (proxyRes: any, req: any) => {
    const meta = requestLogMeta.get(req)
    if (!meta) return

    const chunks: Buffer[] = []

    proxyRes.on('data', (chunk: Buffer) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })

    proxyRes.on('end', () => {
      const log = formatResponseLog(meta, {
        statusCode: proxyRes.statusCode,
        headers: proxyRes.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      })

      writeProxyLog(meta.fileName, log, logDir)
      console.info(log)
      requestLogMeta.delete(req)
    })
  })

  proxy.on('error', (error: Error, req: any) => {
    const meta = requestLogMeta.get(req)
    if (!meta) return

    const log = formatResponseLog(meta, { error: error.message })

    writeProxyLog(meta.fileName, log, logDir)
    console.info(log)
    requestLogMeta.delete(req)
  })
}

function attachToProxyConf(
  proxyConf: Record<string, any>,
  proxyPath: string,
  options: {
    target?: string
    label?: string
    logFileName?: string | ((data: { sourcePath: string; targetUrl: string }) => string)
    shouldLog?: (data: { sourcePath: string; targetUrl: string }) => string | false
    logResponse?: boolean
    proxyChain?: string[]
    logDir?: string
  },
) {
  const proxyOption = proxyConf[proxyPath]
  if (typeof proxyOption !== 'object') return

  const target =
    options.target || (typeof proxyOption.target === 'string' ? proxyOption.target : '')
  if (!target) return

  const configure = proxyOption.configure
  proxyOption.configure = (proxy: any, proxyOpts: any) => {
    attachProxyCurlLogger(proxy, {
      ...options,
      target,
      label: options.label || proxyPath.replace(/^\/+/, '').replace(/\//g, ':'),
    })
    configure?.(proxy, proxyOpts)
  }
}

// ==================== 公共 API ====================

export function applyProxyCurlLogger(
  proxyConf: Record<string, any>,
  options: ProxyCurlLoggerOptions,
) {
  const {
    config: proxyDebugConfig,
    parser,
    proxyChain: globalProxyChain,
    proxyPaths,
    logDir,
  } = options

  const hasParser = !!parser
  let parsedPatterns: ApiPattern[] = []

  if (parser) {
    try {
      parsedPatterns = parser()
      console.info(`[proxy-curl-logger] parsed ${parsedPatterns.length} API patterns from router`)
    } catch (e: any) {
      console.warn(
        `[proxy-curl-logger] parser failed: ${e.message}, falling back to manual monitors only`,
      )
    }
  }

  const allMonitors: MonitorConfig[] = [
    ...(proxyDebugConfig.monitors ?? []),
    ...parsedPatterns.map((p) => ({ url: p.path })),
  ]

  if (allMonitors.length === 0) return

  const isMatchMonitor = (sourcePath: string, monitorUrl: string) =>
    isMatch(sourcePath, monitorUrl, hasParser)

  const pathsToMonitor =
    proxyPaths ?? Object.keys(proxyConf).filter((k) => proxyConf[k] !== undefined)

  allMonitors.forEach((monitor) => {
    if (!monitor.url) return

    const effectiveProxyChain =
      monitor.proxyChain ?? (monitor.useProxyChain === true ? globalProxyChain : undefined)

    pathsToMonitor.forEach((proxyPath) => {
      attachToProxyConf(proxyConf, proxyPath, {
        logResponse: monitor.logResponse ?? false,
        logFileName: monitor.logFileName,
        proxyChain: effectiveProxyChain,
        logDir,
        shouldLog: (data) => {
          return isMatchMonitor(data.sourcePath, monitor.url) ||
            isMatchMonitor(data.targetUrl, monitor.url)
            ? monitor.url
            : false
        },
      })
    })
  })

  console.info(
    `[proxy-curl-logger] attached to ${allMonitors.length} monitor(s) on ${pathsToMonitor.length} proxy path(s)`,
  )
}

export function proxyCurlLoggerPlugin(options: ProxyCurlLoggerOptions): Plugin {
  return {
    name: 'proxy-curl-logger',
    config(config) {
      const proxyConf = config.server?.proxy
      if (!proxyConf) return
      applyProxyCurlLogger(proxyConf, options)
    },
  }
}
