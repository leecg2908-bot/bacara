// jsdom 환경은 전역 Uint8Array를 자기 것으로 바꾼다. wrangler가 쓰는 esbuild는 Node의 것이 아니면 시작하지 않는다.
// wrangler보다 먼저 불러야 한다.
globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor
