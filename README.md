# vite-plugin-proxy-curl-logger

把 Vite `server.proxy` 转发的请求自动抓包为可执行的 `curl` 命令，可选记录响应内容。支持多级代理过滤——只记最后打到后端的那一跳。

## 快速开始

```bash
pnpm add -D vite-plugin-proxy-curl-logger
```

在 `vite.config.ts` 的 `defineConfig` 回调里，代理配置构造完后调用 `applyProxyCurlLogger`：

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { applyProxyCurlLogger } from 'vite-plugin-proxy-curl-logger'

export default defineConfig(() => {
  const proxy = {
    '/api': { target: 'http://localhost:8080', changeOrigin: true },
  }

  applyProxyCurlLogger(proxy, {
    config: {
      monitors: [{ url: '/api/users' }],
    },
  })

  return { server: { proxy } }
})
```

启动 `vite` 后，命中 `/api/users` 的请求会在终端打印 curl 命令，同时落盘到 `.log/`。

## 配置项

### `ProxyCurlLoggerOptions`

| 字段         | 类型               | 必填 | 说明                               |
| ------------ | ------------------ | ---- | ---------------------------------- |
| `config`     | `ProxyDebugConfig` | 是   | 抓包配置，含 `monitors` 列表       |
| `parser`     | `ApiParser`        | 否   | 自动从源码解析 API 路径            |
| `proxyChain` | `string[]`         | 否   | 全局多级代理链路，monitor 级可覆盖 |
| `proxyPaths` | `string[]`         | 否   | 只监听指定 proxy 路径，默认全部    |
| `logDir`     | `string`           | 否   | 日志目录，默认 `.log`              |

### `ProxyDebugConfig`

```ts
interface ProxyDebugConfig {
  monitors: MonitorConfig[]
}
```

### `MonitorConfig`

| 字段            | 类型       | 必填 | 说明                                      |
| --------------- | ---------- | ---- | ----------------------------------------- |
| `url`           | `string`   | 是   | 要抓包的路径。配 `parser` 后支持 `*` 通配 |
| `logResponse`   | `boolean`  | 否   | 是否记录响应体，默认 `false`              |
| `logFileName`   | `string`   | 否   | 自定义日志文件名，默认按路径生成          |
| `proxyChain`    | `string[]` | 否   | 当前 monitor 专用代理链路（优先级最高）   |
| `useProxyChain` | `boolean`  | 否   | 是否继承全局 `proxyChain`，默认 `false`   |

### 匹配规则

- 不传 `parser`：`url` 与请求路径做**标准化后精确匹配**（UUID、数字等动态段自动归一为 `*`）
- 传了 `parser`：`url` 支持 `*`（单段）和 `**`（多段）通配

```
/api/users/123       → url: /api/users/*
/api/orders/42/logs  → url: /api/orders/*/logs
/api/any/deep/path   → url: /api/**/path
```

## 使用案例

### 案例 1：抓特定接口 + 记录响应

```ts
applyProxyCurlLogger(proxy, {
  config: {
    monitors: [
      { url: '/api/orders', logResponse: true },
      { url: '/api/users/**', logResponse: false },
    ],
  },
})
```

`/api/orders` 会输出响应体，`/api/users/**` 只输出 curl 命令。

### 案例 2：Vue 项目自动解析 API

从路由入口递归扫描源码，自动把所有 `get/post/put/del/...` 调用提取为抓包规则，省去手写 monitors：

```ts
import { applyProxyCurlLogger, createVueApiParser } from 'vite-plugin-proxy-curl-logger'

applyProxyCurlLogger(proxy, {
  config: { monitors: [] },
  parser: createVueApiParser({ routerIndex: 'src/router/index.ts' }),
})
```

### 案例 3：React 项目自动解析

```ts
import { applyProxyCurlLogger, createReactApiParser } from 'vite-plugin-proxy-curl-logger'

applyProxyCurlLogger(proxy, {
  config: { monitors: [] },
  parser: createReactApiParser({ routerIndex: 'src/main.tsx' }),
})
```

### 案例 4：外部 JSON 配置文件

推荐把 monitors 放在单独的 JSON 文件里，配合 `import` 或 Node `require` 读入：

```ts
// vite/proxy-debug-config.json
{
  "monitors": [
    { "url": "/api/orders", "logResponse": true },
    { "url": "/api/chat_message", "useProxyChain": true }
  ]
}
```

```ts
// vite.config.ts
import proxyDebugConfig from './vite/proxy-debug-config.json'

applyProxyCurlLogger(proxy, {
  config: proxyDebugConfig,
  parser: createVueApiParser({ routerIndex: 'src/router/index.ts' }),
})
```

JSON 里每个 monitor 可选字段：

```json
{
  "url": "要抓包的路径",
  "logResponse": false,
  "logFileName": "自定义日志名",
  "proxyChain": ["http://localhost:3000/admin/api", "http://localhost:3001/chat/api"],
  "useProxyChain": true
}
```

### 案例 5：多级代理——只记最终请求

开发环境经常经过多层代理（浏览器 → admin:3000 → chat:3001 → 真实后端），不想记录中间跳的 curl：

```ts
applyProxyCurlLogger(proxy, {
  config: {
    monitors: [{ url: '/api/chat_message', useProxyChain: true }],
  },
  proxyChain: ['http://localhost:3000/admin/api', 'http://localhost:3001/chat/api'],
})
```

`useProxyChain: true` 让该 monitor 继承全局 `proxyChain`。插件会跳过 origin 命中 proxyChain 的中间跳，只记最终打到真实后端的 curl。

如果某个 monitor 需要独立链路，直接在 JSON 里写 `proxyChain` 字段（覆盖全局）。

### 案例 6：混合手动 + 自动 monitors

手动 monitors 和 parser 自动生成的规则会合并：

```ts
applyProxyCurlLogger(proxy, {
  config: {
    monitors: [{ url: '/api/export', logFileName: 'export', logResponse: true }],
  },
  parser: createVueApiParser({ routerIndex: 'src/router/index.ts' }),
})
```

手动写的 `url` 精确匹配，parser 生成的带通配 `*`，两者同时生效。

## 日志示例

```text
curl 'http://localhost:8080/api/orders/42' \
  -X 'POST' \
  -H 'content-type: application/json' \
  --data-raw '{"status":"paid"}'
# 2026-07-06 10:30:00 backend-request:api
# response
# status: 200
# duration: 56ms
# body:
# {
#   "id": 42,
#   "status": "paid"
# }
```

- 超过 100KB 的请求体和超过 200KB 的响应体会省略为 `[body omitted: xxx bytes]`
- 二进制 Content-Type 的 body 直接省略大小

## API

### `applyProxyCurlLogger(proxyConf, options)`

在 `defineConfig` 回调里调用，直接修改 proxy 配置对象，挂载 curl 日志监听。

### `createVueApiParser(options)` / `createReactApiParser(options)`

从路由入口递归扫描本地 import，提取 API 路径模式。

```ts
interface ApiParserOptions {
  routerIndex: string // 入口文件，相对项目根
  root?: string // 项目根，默认 process.cwd()
}
```

### `createBackendRequestMatcher(urls, options)`

手动创建路径匹配器，兼容旧用法。

### 类型导出

```ts
import type {
  MonitorConfig,
  ProxyDebugConfig,
  ProxyCurlLoggerOptions,
} from 'vite-plugin-proxy-curl-logger'
```

## 注意事项

- 仅开发环境生效，不影响生产构建。
- `.log/` 目录建议加入 `.gitignore`。
- parser 扫描失败时会回退到手动 monitors，不影响服务启动。
