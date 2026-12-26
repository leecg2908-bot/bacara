// 로컬에서 로그인 코드를 메일 대신 받아 보여 주는 페이지. 코드는 메모리에만 두고 이 컴퓨터에서만 열린다.
import { createServer } from 'node:http'

const KEEP = 10
const escape = (text) => String(text).replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`)

const page = (rows) => `<!doctype html>
<html lang="ko">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="refresh" content="3">
<title>로그인 코드</title>
<style>body{font:16px system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem}ul{padding:0}li{list-style:none;margin:1rem 0}b{font:700 2rem ui-monospace,monospace;letter-spacing:.15em;display:block}</style>
<h1>로그인 코드</h1>
<p>메일 대신 여기에 나옵니다. 맨 위가 가장 최근 코드입니다.</p>
<ul>${rows.map(({ code, to }) => `<li><b>${escape(code)}</b>${escape(to)}</li>`).join('') || '<li>쓸 수 있는 코드가 없습니다.</li>'}</ul>
</html>`

export function createMailbox() {
  const mails = []
  return createServer(async (request, response) => {
    // 다른 사이트가 자기 주소를 이 컴퓨터로 돌려 코드를 읽지 못하게 한다.
    const { hostname } = new URL(`http://${request.headers.host}`)
    if (!['localhost', '127.0.0.1'].includes(hostname)) return response.writeHead(403).end()
    if (request.method === 'POST') {
      let body = ''
      for await (const chunk of request) body += chunk
      mails.unshift(JSON.parse(body))
      mails.length = Math.min(mails.length, KEEP)
      return response.writeHead(204).end()
    }
    const now = Date.now()
    response
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      .end(page(mails.filter(({ expiresAt }) => expiresAt > now)))
  })
}
