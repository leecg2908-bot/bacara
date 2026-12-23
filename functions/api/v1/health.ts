// 서버가 살아 있는지만 알린다. D1 상태, 버전, 환경 이름은 응답에 넣지 않는다.
// 루트 타입 검사(테스트가 가져온다)에서도 컴파일되도록 표준 타입만 쓴다.
export function onRequest({ request }: { request: Request }): Response {
  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }

  if (request.method !== 'GET') {
    return new Response(null, { status: 405, headers: { ...headers, allow: 'GET' } })
  }
  return Response.json({ status: 'ok' }, { headers })
}
