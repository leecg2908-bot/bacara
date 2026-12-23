// 앱 파일을 저장해 두고 인터넷 없이도 연다 (사용자 플로우 9장). 기록은 IndexedDB에 있어 여기서 다루지 않는다.
// 빌드할 때 vite 플러그인(serviceWorkerPlugin.ts)이 아래 두 값을 채운다. 다른 파일을 import하지 않는다.
declare const __PRECACHE__: readonly string[]
declare const __VERSION__: string

const worker = self as unknown as ServiceWorkerGlobalScope
const APP_CACHE = `app-${__VERSION__}`
/** 글꼴 조각은 많아서 미리 받지 않고 쓴 것만 남긴다. */
const FONT_CACHE = 'fonts-v1'

worker.addEventListener('install', (event) => {
  // skipWaiting을 부르지 않는다. 기록 중인 화면이 갑자기 새 버전으로 바뀌면 안 된다.
  event.waitUntil(caches.open(APP_CACHE).then((cache) => cache.addAll(__PRECACHE__.map((path) => new Request(path, { cache: 'reload' })))))
})

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('app-') && name !== APP_CACHE) await caches.delete(name)
      }
      await worker.clients.claim()
    })(),
  )
})

worker.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') void worker.skipWaiting()
})

worker.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== worker.location.origin || url.pathname.startsWith('/api/')) return
  // 주소마다 파일이 따로 있지 않고 모두 index.html이 그린다.
  if (request.mode === 'navigate') event.respondWith(fromCache('/', request))
  else if (url.pathname.endsWith('.woff2')) event.respondWith(font(request))
  else event.respondWith(fromCache(request, request))
})

async function fromCache(key: string | Request, request: Request): Promise<Response> {
  const cache = await caches.open(APP_CACHE)
  // 서버가 Vary: Origin을 보내면 저장할 때와 읽을 때의 헤더가 달라 찾지 못한다. 같은 주소의 내용은 하나뿐이다.
  return (await cache.match(key, { ignoreVary: true })) ?? fetch(request)
}

async function font(request: Request): Promise<Response> {
  const cache = await caches.open(FONT_CACHE)
  const stored = await cache.match(request, { ignoreVary: true })
  if (stored) return stored
  const response = await fetch(request)
  // 저장 공간이 부족해도 글꼴은 보여 준다.
  if (response.ok) await cache.put(request, response.clone()).catch(() => {})
  return response
}
