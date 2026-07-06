import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { collectLocalImports, extractApiPatterns } from './common'
import type { ApiParserOptions } from '../types'

const REACT_REQUEST_FNS = ['axios.get', 'axios.post', 'axios.put', 'axios.delete', 'fetch']

/**
 * 创建 React 项目的 API 解析器。
 * 从 routerIndex 出发递归分析本地 import，提取 API 路径模式。
 */
export function createReactApiParser(options: ApiParserOptions): () => { path: string }[] {
  const root = resolve(options.root || process.cwd())
  const entryFile = resolve(root, options.routerIndex)

  return () => {
    const files = collectLocalImports(entryFile)
    const allPatterns: { path: string }[] = []

    for (const file of files) {
      const content = readFileSync(file, 'utf8')
      allPatterns.push(...extractApiPatterns(content, REACT_REQUEST_FNS))
    }

    return allPatterns
  }
}
