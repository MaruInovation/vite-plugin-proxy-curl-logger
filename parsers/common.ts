import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/** 从入口文件递归收集所有本地 import 的文件路径 */
export function collectLocalImports(entryFile: string, visited = new Set<string>()): string[] {
  if (visited.has(entryFile)) return []
  visited.add(entryFile)

  let content: string
  try {
    content = readFileSync(entryFile, 'utf8')
  } catch {
    return []
  }

  const files: string[] = [entryFile]
  const importRegex = /import\s+(?:[\s\S]*?from\s+)?['"](\.\.?\/[^'"]+)['"]/g

  for (const match of content.matchAll(importRegex)) {
    const importPath = match[1]
    const resolved = resolve(dirname(entryFile), importPath)

    for (const ext of ['', '.ts', '.tsx', '.vue', '/index.ts', '/index.tsx', '/index.vue']) {
      const fullPath = resolved + ext
      try {
        readFileSync(fullPath, 'utf8')
        files.push(...collectLocalImports(fullPath, visited))
        break
      } catch {
        // 文件不存在，继续尝试
      }
    }
  }

  return files
}

/** 把 UUID、纯数字、长哈希、已知动态值替换为 * */
export function normalizeDynamicSegments(
  path: string,
  dynamicSegments: string[] = ['default'],
): string {
  const dynamicSet = new Set(dynamicSegments)

  return path
    .split('/')
    .map((segment) => {
      if (
        segment === '*' ||
        dynamicSet.has(segment) ||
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

/**
 * 从源码内容中提取 API 路径模式。
 * @param content 文件源码
 * @param requestFns 请求方法名列表，如 ['get', 'post', 'axios.get']
 */
export function extractApiPatterns(content: string, requestFns: string[]): { path: string }[] {
  const patterns: { path: string }[] = []
  const fnNames = requestFns.join('|')

  // 匹配模板字符串：`/api/xxx/${id}/yyy`
  const templateRegex = /`([^`]*\$\{[^`]+}[^`]*)`/g
  for (const match of content.matchAll(templateRegex)) {
    const path = match[1]
      .replace(/\$\{\s*[^}]*prefix[^}]*\}/gi, '')
      .replace(/\$\{[^}]+\}/g, '*')
      .replace(/\/+/g, '/')
    if (path && path !== '/' && !path.includes('://')) {
      patterns.push({ path: path.startsWith('/') ? path : `/${path}` })
    }
  }

  // 匹配字符串参数调用：get('/api/xxx')
  const stringRegex = new RegExp(`\\b(?:${fnNames})\\s*\\(\\s*(['"])(.*?)\\1`, 'g')
  for (const match of content.matchAll(stringRegex)) {
    const path = match[2]
    if (path && path !== '/' && !path.includes('://')) {
      patterns.push({ path: path.startsWith('/') ? path : `/${path}` })
    }
  }

  // 去重 & 标准化动态段
  const seen = new Set<string>()
  return patterns.filter((p) => {
    const normalized = normalizeDynamicSegments(p.path)
    if (seen.has(normalized)) return false
    seen.add(normalized)
    p.path = normalized
    return true
  })
}
