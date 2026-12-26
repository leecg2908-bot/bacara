import { request } from 'node:http'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createMailbox } from './lib/login-mailbox.mjs'

let mailbox
let url
beforeEach(async () => {
  mailbox = createMailbox()
  await new Promise((done) => mailbox.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${mailbox.address().port}/`
})
afterEach(() => new Promise((done) => mailbox.close(done)))

const send = (mail) => fetch(url, { method: 'POST', body: JSON.stringify({ to: 'a@example.com', code: '111111', expiresAt: Date.now() + 60_000, ...mail }) })
const read = async () => (await fetch(url)).text()

it('가장 최근 코드를 맨 위에 보여 준다', async () => {
  expect(await read()).toContain('쓸 수 있는 코드가 없습니다')
  await send({ code: '111111' })
  await send({ code: '222222' })
  expect((await read()).match(/\d{6}(?=<\/b>)/g)).toEqual(['222222', '111111'])
})

it('만료된 코드는 보여 주지 않는다', async () => {
  await send({ code: '333333', expiresAt: Date.now() - 1 })
  expect(await read()).not.toContain('333333')
})

it('받은 글을 화면의 태그로 쓰지 않는다', async () => {
  await send({ to: '<img src=x>' })
  expect(await read()).not.toContain('<img')
})

it('다른 이름으로 들어온 요청에는 코드를 주지 않는다', async () => {
  await send({ code: '444444' })
  const { status, body } = await new Promise((done) =>
    request(url, { headers: { host: 'evil.example' } }, async (response) => {
      let text = ''
      for await (const chunk of response) text += chunk
      done({ status: response.statusCode, body: text })
    }).end(),
  )
  expect(status).toBe(403)
  expect(body).toBe('')
})
