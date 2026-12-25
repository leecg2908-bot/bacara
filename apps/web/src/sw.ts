// 앱 파일을 저장해 두고 인터넷 없이도 연다 (사용자 플로우 9장). 기록은 IndexedDB에 있어 여기서 다루지 않는다.
// 빌드할 때 vite 플러그인(serviceWorkerPlugin.ts)이 아래 두 값을 채운다. 다른 파일을 import하지 않는다.
declare const __PRECACHE__: readonly string[]
declare const __VERSION__: string

const worker = self as unknown as ServiceWorkerGlobalScope
const APP_CACHE = `app-${__VERSION__}`
/** 글꼴 조각은 많아서 미리 받지 않고 쓴 것만 남긴다. */
const FONT_CACHE = 'fonts-v1'
/** 글꼴 조각은 배포마다 파일 이름이 바뀌어 안 쓰는 것이 한없이 쌓인다. 이보다 많으면 켤 때 통째로 비운다. 글꼴은 다시 받으면 된다. */
const FONT_LIMIT = 256
/** 마지막으로 켠 버전의 캐시 이름을 적는다. 받기만 하고 켜지 않은 버전도 캐시가 있어 캐시의 순서로는 알 수 없다. */
const STATE_CACHE = 'state-v1'
const LAST_USED = '/last-used'

worker.addEventListener('install', (event) => {
  // skipWaiting을 부르지 않는다. 기록 중인 화면이 갑자기 새 버전으로 바뀌면 안 된다.
  event.waitUntil(
    (async () => {
      // 되돌린 배포는 지금 쓰는 버전을 다시 받는다. 그때는 실패해도 쓰던 파일을 지우지 않는다.
      const isKept = (await caches.keys()).includes(APP_CACHE)
      const cache = await caches.open(APP_CACHE)
      // 검증을 거쳐 저장해 둔 파일은 다시 받지 않는다. 쓰는 중인 캐시에 다시 쓰면, 배포가 퍼지는 사이의 서버가 준 다른 버전의 응답으로 덮어쓸 수 있다.
      const stored = isKept ? new Set((await cache.keys()).map((request) => new URL(request.url).pathname)) : null
      try {
        await Promise.all(__PRECACHE__.map((path) => (stored?.has(path) ? undefined : save(cache, path))))
      } catch (error) {
        if (!isKept) await caches.delete(APP_CACHE)
        throw error
      }
    })(),
  )
})

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const state = await caches.open(STATE_CACHE)
      // 새로고침하지 않은 탭은 아직 바로 앞 버전이다. 처음 여는 화면을 찾을 수 있게 그 캐시는 남긴다.
      const previous = await (await state.match(LAST_USED))?.text()
      const stored = await caches.keys()
      const names = stored.filter((name) => name.startsWith('app-'))
      // 이 버전보다 뒤에 만든 캐시는 지금 받고 있는 더 새 버전일 수 있어 두고, 다음에 정리한다.
      const current = names.indexOf(APP_CACHE)
      if (current > 0) {
        for (const name of names.slice(0, current)) if (name !== previous) await caches.delete(name)
      }
      // 글꼴은 조각 수가 상한을 넘으면 통째로 비운다. 쓰는 글꼴은 다음에 열 때 다시 받는다.
      if (stored.includes(FONT_CACHE) && (await (await caches.open(FONT_CACHE)).keys()).length > FONT_LIMIT) await caches.delete(FONT_CACHE)
      await state.put(LAST_USED, new Response(APP_CACHE))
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

/** 없는 파일에도 서버가 index.html을 200으로 준다. */
const isPage = (response: Response) => (response.headers.get('content-type') ?? '').startsWith('text/html')

/** 배포가 퍼지는 사이 파일 대신 온 index.html을 저장하면 새로고침해도 앱이 열리지 않는다. 설치를 그만두고 쓰던 버전을 쓴다. */
async function save(cache: Cache, path: string): Promise<void> {
  const response = await fetch(path, { cache: 'reload' })
  if (!response.ok || isPage(response) !== (path === '/')) throw new Error(`${path}: ${response.status}`)
  await cache.put(path, response)
}

async function fromCache(key: string | Request, request: Request): Promise<Response> {
  const cache = await caches.open(APP_CACHE)
  // 서버가 Vary: Origin을 보내면 저장할 때와 읽을 때의 헤더가 달라 찾지 못한다. 같은 주소의 내용은 하나뿐이다.
  const options = { ignoreVary: true }
  // 새로고침하지 않은 탭의 파일은 앞 버전의 캐시에 있다. 이름에 내용의 해시가 있어 섞이지 않는다.
  return (await cache.match(key, options)) ?? (await caches.match(key, options)) ?? fetch(request)
}

async function font(request: Request): Promise<Response> {
  const cache = await caches.open(FONT_CACHE)
  const stored = await cache.match(request, { ignoreVary: true })
  if (stored) return stored
  const response = await fetch(request)
  // 저장 공간이 부족해도 글꼴은 보여 준다.
  if (response.ok && !isPage(response)) await cache.put(request, response.clone()).catch(() => {})
  return response
}
