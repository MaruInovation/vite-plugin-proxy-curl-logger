// ==================== 类型定义 ====================

export interface MonitorConfig {
  url: string
  logResponse?: boolean
  logFileName?: string
  /** 多级代理链路（优先级最高）。不填则看 useProxyChain / 全局 proxyChain */
  proxyChain?: string[]
  /** 是否启用多级代理过滤（优先级低于 proxyChain）。默认 false，需显式设为 true 才会继承全局 proxyChain */
  useProxyChain?: boolean
}

export interface ProxyDebugConfig {
  monitors: MonitorConfig[]
}

export interface ApiPattern {
  path: string
  method?: string
}

export interface ApiParserOptions {
  /** 项目根目录，默认 process.cwd() */
  root?: string
  /** 路由入口文件路径（相对于 root） */
  routerIndex: string
}

export type ApiParser = () => ApiPattern[]

export interface ProxyCurlLoggerOptions {
  /** 抓包配置，包含 monitors 列表 */
  config: ProxyDebugConfig
  /** 路由/API 解析器，用于自动生成抓包规则 */
  parser?: ApiParser
  /** 多级代理链路（全局默认，优先级最低）。monitor 级别的 proxyChain 会覆盖此值 */
  proxyChain?: string[]
  /** 要挂载监听的 proxy 路径，不传则监听所有 proxy */
  proxyPaths?: string[]
  /** 日志输出目录，默认 '.log' */
  logDir?: string
}
