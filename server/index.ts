import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { getRequestListener } from '@hono/node-server'
import { createApp, type Via } from './app.ts'
import { ROOT } from './paths.ts'
import { closePhone, isPhoneToken, PHONE_COOKIE, resumePhone, startPhone } from './phone.ts'

const PORT = Number(process.env.PORT ?? 4747)
const PHONE_PORT = PORT + 1
const isDev = process.argv.includes('--dev')

const app = createApp({ port: PORT, startPhoneAccess: () => startPhone(handler('phone'), PHONE_PORT) })

type Next = (request: IncomingMessage, response: ServerResponse) => void
let serveInterface: Next

const cookieToken = (request: IncomingMessage) => new RegExp(`(?:^|;\\s*)${PHONE_COOKIE}=([\\w-]+)`).exec(request.headers.cookie ?? '')?.[1]

function handler(via: Via): RequestListener {
  const api = getRequestListener((request) => app.fetch(request, { via }))
  return (request, response) => {
    const path = (request.url ?? '/').split('?')[0]!
    if (path === '/pair' || path === '/api' || path.startsWith('/api/')) return void api(request, response)
    if (via === 'phone' && !isPhoneToken(cookieToken(request))) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Scan the code on your computer to connect this phone.')
      return
    }
    serveInterface(request, response)
  }
}

const server = createServer(handler('computer'))

if (isDev) {
  const { createServer: createVite } = await import('vite')
  const vite = await createVite({ root: ROOT, appType: 'spa', server: { middlewareMode: true, hmr: { server } } })
  serveInterface = vite.middlewares
} else {
  serveInterface = staticFiles(join(ROOT, 'dist'))
}

function staticFiles(folder: string): Next {
  if (!existsSync(join(folder, 'index.html'))) {
    console.error('The interface is not built yet. Run `pnpm start`, which builds it first.')
    process.exit(1)
  }
  const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' }
  const headers = {
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data: https://*.numista.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  }
  return async (request, response) => {
    try {
      const path = normalize(decodeURIComponent((request.url ?? '/').split('?')[0]!))
      const wanted = join(folder, path)
      const isFile = wanted.startsWith(folder + sep) && extname(wanted) !== '' && existsSync(wanted)
      const file = isFile ? wanted : join(folder, 'index.html')
      const body = await readFile(file)
      response.writeHead(200, {
        ...headers,
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        // Vite puts a content hash in every name under /assets.
        'Cache-Control': isFile && path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      response.end(body)
    } catch {
      response.writeHead(400).end()
    }
  }
}

server.once('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Start with another one: PORT=5000 pnpm start` : error)
  process.exit(1)
})
// Loopback only. A phone gets in through its own listener, and only after pairing.
server.listen(PORT, '127.0.0.1', () => console.log(`\n  Obverse is running at http://localhost:${PORT}\n`))
void resumePhone(handler('phone'), PHONE_PORT)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    closePhone()
    server.close()
    server.closeAllConnections()
    process.exit(0)
  })
}
