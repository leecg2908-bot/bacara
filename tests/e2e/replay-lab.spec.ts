// 복기실(replay-lab). 서버 없이 HTML 한 파일로 열어, 합성한 로드 판의 사진과 영상을 사용자가 고른 것처럼 넣는다.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'

const LAB = join(import.meta.dirname, '../../replay-lab')
const SEQUENCE = 'BPPPBPPPPPBPPBBPTPBBPBBBPPPBPBPBBPPBPBPPPPPB'

interface Picture {
  width: number
  height: number
  pixels: string
}

let folder: string
const at = (name: string) => join(folder, name)

/** 사진 두 장과, 41판 화면 뒤에 44판 화면이 나오는 영상을 브라우저로 만든다. */
async function makeFiles(browser: Browser, screens: Picture[]) {
  const page = await browser.newPage()
  const files = await page.evaluate(async (pictures) => {
    const [before, after] = pictures.map(({ width, height, pixels }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height })
      const data = Uint8ClampedArray.from(atob(pixels), (letter) => letter.charCodeAt(0))
      canvas.getContext('2d')?.putImageData(new ImageData(data, width, height), 0, 0)
      return canvas
    })
    if (!before || !after) throw new Error('화면이 두 장 있어야 합니다.')
    const film = Object.assign(document.createElement('canvas'), { width: before.width, height: before.height })
    let shown = before
    const timer = setInterval(() => film.getContext('2d')?.drawImage(shown, 0, 0), 40)
    const stream = film.captureStream(25)
    const recordFilm = (slice?: number) => {
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 20_000_000 })
      const parts: Blob[] = []
      recorder.ondataavailable = (event) => parts.push(event.data)
      const file = new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        recorder.onstop = () => reader.readAsDataURL(new Blob(parts))
      })
      recorder.start(slice)
      return { recorder, file }
    }
    // 나눠 받으며 녹화하면 브라우저가 파일에 길이를 적지 않는다.
    const films = [recordFilm(), recordFilm(200)]
    await new Promise((resolve) => setTimeout(resolve, 1500))
    shown = after
    await new Promise((resolve) => setTimeout(resolve, 3000))
    for (const { recorder } of films) recorder.stop()
    const [whole = '', sliced = ''] = await Promise.all(films.map(({ file }) => file))
    clearInterval(timer)
    return { '41.png': before.toDataURL(), '44.png': after.toDataURL(), 'lab.webm': whole, 'no-length.webm': sliced }
  }, screens)
  await page.close()
  for (const [name, text] of Object.entries(files)) writeFileSync(at(name), Buffer.from(text.slice(text.indexOf(',') + 1), 'base64'))
}

test.beforeAll(async ({ browser }) => {
  folder = mkdtempSync(join(tmpdir(), 'replay-lab-'))
  const load = (name: string) => import(pathToFileURL(join(LAB, name)).href)
  const [{ buildPage }, { screenOf }] = await Promise.all([load('build.mjs'), load('examples.mjs')])
  writeFileSync(at('Bacara.html'), await buildPage())
  await makeFiles(browser, [41, 44].map((count) => {
    const { width, height, data } = screenOf(count)
    return { width, height, pixels: Buffer.from(data).toString('base64') }
  }))
})
test.afterAll(() => rmSync(folder, { recursive: true, force: true }))

let errors: string[]
let dialogs: string[]
test.beforeEach(async ({ page }) => {
  errors = []
  dialogs = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type())
    void dialog.accept()
  })
  await page.goto(pathToFileURL(at('Bacara.html')).href)
})
test.afterEach(() => expect(errors).toEqual([]))

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const pick = (page: Page, name: string) => page.locator('#file').setInputFiles(at(name))
const info = (page: Page) => page.locator('#readInfo')
const status = (page: Page) => page.locator('#status')
const count = (page: Page, rounds: number) => expect(page.locator('#count')).toHaveText(`${rounds}판`)
const ball = (page: Page, round: number) => page.locator('.ball').nth(round - 1)
const film = (page: Page) => page.locator('#video').evaluate((video: HTMLVideoElement) => ({ time: video.currentTime, isPaused: video.paused, length: video.duration }))
const found = (page: Page, total: number, added: string) => expect(info(page)).toHaveText(`총 ${total}판 · 추가 후보 ${added.length}판 ${added}`)

async function record(page: Page, sequence: string) {
  await page.getByLabel('결과 일괄 입력').fill(sequence)
  await button(page, '끝에 추가').click()
}

async function download(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()])
  const path = at(`${test.info().testId}-${file.suggestedFilename()}`)
  await file.saveAs(path)
  return path
}

test('원본 기록 44판을 열어도 확률은 기본값으로 보여 준다', async ({ page }) => {
  await button(page, '원본 기록 44판').click()
  await count(page, 44)
  await expect(page.getByLabel('확률 계산 방식')).toHaveValue('prior')
  await expect(page.locator('#comparison')).toHaveText('직전 결과별 추정의 오차가 기본 확률보다 0.00593 높습니다.')
})

test('영상에서 새 판만 추가하고, 다시 읽어도 겹치지 않고, 구슬을 누르면 본 시점으로 돌아간다', async ({ page }) => {
  await pick(page, 'lab.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  await button(page, '확인 후 추가').click()
  await count(page, 41)

  await page.getByLabel('재생 중 자동 판독').check()
  await button(page, '재생').click()
  await found(page, 44, 'PPB')
  await button(page, '확인 후 추가').click()
  await count(page, 44)
  await expect(page.locator('#roundInfo')).toContainText('44판 · 뱅커 · 관측 0:0')
  await expect.poll(async () => (await film(page)).isPaused).toBe(true)
  await button(page, '현재 판독').click()
  await expect(info(page)).toHaveText('기록과 일치합니다. 추가할 판이 없습니다.')
  await expect(button(page, '확인 후 추가')).toBeDisabled()

  await ball(page, 41).click()
  await expect.poll(async () => (await film(page)).time).toBe(0)
  await ball(page, 44).click()
  await expect.poll(async () => (await film(page)).time).toBeGreaterThan(1)
  expect(await film(page)).toMatchObject({ isPaused: true })
  await expect(info(page)).toHaveText('이동한 화면에서 다시 판독하세요.')
})

test('재생을 멈춰 한 번만 읽은 화면은 어떻게 이어 읽는지 알린다', async ({ page }) => {
  await pick(page, 'lab.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  await page.getByLabel('재생 중 자동 판독').check()
  await button(page, '재생').click()
  await page.waitForFunction(() => {
    if (!document.querySelector('#readInfo')?.textContent?.includes('한 번 더')) return false
    document.querySelector('video')?.pause()
    return true
  })
  await expect(info(page)).toHaveText('재생이 멈춰 한 번만 읽었습니다. 이 화면을 읽으려면 현재 판독을 누르세요.')
  await button(page, '현재 판독').click()
  await expect(button(page, '확인 후 추가')).toBeEnabled()
})

test('같은 파일을 다시 고르면 처음부터 다시 연다', async ({ page }) => {
  await pick(page, 'lab.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  await button(page, '재생').click()
  await expect.poll(async () => (await film(page)).time).toBeGreaterThan(0.5)
  await pick(page, 'lab.webm')
  await expect.poll(async () => await film(page)).toMatchObject({ time: 0, isPaused: true })
  await expect(button(page, '재생')).toBeVisible()
  await found(page, 41, SEQUENCE.slice(0, 41))
})

test('재생하던 영상을 사진으로 바꾸면 영상의 시점을 붙이지 않는다', async ({ page }) => {
  await pick(page, 'lab.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  await button(page, '확인 후 추가').click()
  await page.getByLabel('재생 중 자동 판독').check()
  await button(page, '재생').click()
  await pick(page, '44.png')
  await found(page, 44, 'PPB')
  await expect(page.locator('#transport')).toBeHidden()
  await expect(page.getByLabel('재생 중 자동 판독')).toBeDisabled()
  await expect(page.getByLabel('재생 중 자동 판독')).not.toBeChecked()
  await button(page, '확인 후 추가').click()
  await expect(page.locator('#roundInfo')).toHaveText('44판 · 뱅커')
})

test('재생하던 영상을 다른 영상으로 바꾸면 버튼도 멈춘 상태로 돌아간다', async ({ page }) => {
  await pick(page, 'lab.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  await button(page, '재생').click()
  await expect(button(page, '일시 정지')).toBeVisible()
  await pick(page, 'no-length.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  expect(await film(page)).toMatchObject({ time: 0, isPaused: true })
  await expect(button(page, '재생')).toBeVisible()
})

test('길이가 적히지 않은 영상도 끝까지 옮길 수 있다', async ({ page }) => {
  await pick(page, 'no-length.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  const { length, time } = await film(page)
  expect(length).toBeGreaterThan(3)
  expect(length).toBeLessThan(20)
  expect(time).toBe(0)
  await expect(page.getByLabel('영상 시점')).toHaveAttribute('max', String(length))
})

test('화면을 누르기만 하면 찾은 위치를 잃지 않고, 끌면 그 자리를 읽는다', async ({ page }) => {
  await pick(page, '41.png')
  await found(page, 41, SEQUENCE.slice(0, 41))
  const screen = page.locator('#roi')
  await screen.click({ position: { x: 5, y: 5 } })
  await found(page, 41, SEQUENCE.slice(0, 41))
  await button(page, '현재 판독').click()
  await found(page, 41, SEQUENCE.slice(0, 41))

  const box = await screen.boundingBox()
  if (!box) throw new Error('화면이 보이지 않습니다.')
  await page.mouse.move(box.x + 5, box.y + 5)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + 40)
  await page.mouse.up()
  await expect(info(page)).toHaveText('로드 판이 너무 작습니다. 화면을 확대하세요.')
  await expect(button(page, '확인 후 추가')).toBeDisabled()
})

test('공유를 끝내면 알리고, 확인하지 않은 후보만 버린다', async ({ page }) => {
  const pixels = readFileSync(at('41.png')).toString('base64')
  await page.evaluate(async (source) => {
    const image = Object.assign(new Image(), { src: `data:image/png;base64,${source}` })
    await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
    setInterval(() => canvas.getContext('2d')?.drawImage(image, 0, 0), 50)
    const stream = canvas.captureStream(20)
    Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia: async () => stream } })
    Object.assign(window, {
      endShare() {
        for (const track of stream.getTracks()) {
          track.stop()
          track.dispatchEvent(new Event('ended'))
        }
      },
    })
  }, pixels)
  await record(page, SEQUENCE.slice(0, 40))
  await button(page, '화면 공유').click()
  await found(page, 41, 'P')
  await page.getByLabel('재생 중 자동 판독').check()
  await found(page, 41, 'P')
  await page.evaluate(() => (window as unknown as { endShare(): void }).endShare())
  await expect(status(page)).toHaveText('화면 공유가 끝났습니다. 추가한 기록은 그대로 있습니다. 이어서 읽으려면 다시 공유하세요.')
  await expect(button(page, '확인 후 추가')).toBeDisabled()
  await expect(page.getByLabel('재생 중 자동 판독')).not.toBeChecked()
  await count(page, 40)
})

test('후보가 있는 채 기록을 고치면 후보를 버리고, 되돌린 뒤 다시 읽는다', async ({ page }) => {
  await record(page, SEQUENCE.slice(0, 41))
  await pick(page, '44.png')
  await found(page, 44, 'PPB')
  await page.getByText('선택한 결과 수정 · 카드 입력').click()
  await page.getByLabel('선택 판 결과').selectOption('T')
  await button(page, '수정 적용').click()
  await expect(button(page, '확인 후 추가')).toBeDisabled()
  await button(page, '현재 판독').click()
  await expect(button(page, '확인 후 추가')).toBeDisabled()

  await button(page, '되돌리기').click()
  await button(page, '현재 판독').click()
  await found(page, 44, 'PPB')
  await button(page, '확인 후 추가').click()
  await count(page, 44)
  await button(page, '되돌리기').click()
  await count(page, 41)
})

test('저장한 기록을 그대로 다시 열고, CSV에는 각 판을 보기 전의 확률을 적는다', async ({ page }) => {
  await pick(page, 'lab.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  await button(page, '확인 후 추가').click()
  await record(page, 'bt')
  const saved = await download(page, '기록 저장')
  const [head = '', ...lines] = readFileSync(await download(page, 'CSV'), 'utf8').replace('\ufeff', '').split('\r\n')
  const names = head.split(',')
  const rows = lines.map((line) => Object.fromEntries(line.split(',').map((value, index) => [names[index], value])))
  expect(rows.map((row) => row.outcome).join('')).toBe(`${SEQUENCE.slice(0, 41)}BT`)
  expect(rows[40]).toMatchObject({ round: '41', observed_s: '0', demo: 'false', cards: '', shoe_B: '' })
  expect(rows[42]).toMatchObject({ round: '43', observed_s: '' })

  await page.reload()
  await page.locator('#load').setInputFiles(saved)
  await count(page, 43)
  // 확률을 화면에서 읽어 CSV의 같은 판과 비교한다. 41판까지 본 뒤의 추정이 42판의 줄에 있어야 한다.
  await ball(page, 41).click()
  await page.getByLabel('확률 계산 방식').selectOption('trend')
  const shown = await page.locator('#bars b').allTextContents()
  expect(['trend_B', 'trend_P', 'trend_T'].map((name) => `${(Number(rows[41]?.[name]) * 100).toFixed(3)}%`)).toEqual(shown)
  const again = await download(page, '기록 저장')
  expect(JSON.parse(readFileSync(again, 'utf8'))).toEqual(JSON.parse(readFileSync(saved, 'utf8')))

  await pick(page, 'lab.webm')
  await page.getByLabel('영상 시점').fill('2')
  await expect.poll(async () => (await film(page)).time).toBe(2)
  await ball(page, 41).click()
  await expect.poll(async () => (await film(page)).time).toBe(0)
})

test('저장하지 않은 기록이 있을 때만 창을 닫기 전에 묻는다', async ({ page }) => {
  await record(page, 'BP')
  await page.reload()
  expect(dialogs).toEqual(['beforeunload'])
  await count(page, 0)

  await record(page, 'BP')
  await download(page, '기록 저장')
  await page.reload()
  await button(page, '원본 기록 44판').click()
  await page.reload()
  expect(dialogs).toEqual(['beforeunload'])
})

test('파일에 든 글을 태그로 넣지 않는다', async ({ page }) => {
  const open = (data: unknown) => page.locator('#load').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  const tag = '<img src="x">'
  const backup = JSON.parse(readFileSync(join(LAB, 'backup.json'), 'utf8'))
  for (const shoe of backup.shoes) shoe.title = tag
  await open(backup)
  await expect(page.locator('#shoes option').first()).toContainText(tag)
  await button(page, '선택한 슈 열기').click()
  await expect(status(page)).toContainText(tag)

  await open({ format: 1, example: false, videoKey: tag, rounds: [{ outcome: 'B', cards: '', time: null, evidence: tag }] })
  await count(page, 1)
  await open({ format: 1, example: false, videoKey: '', rounds: [{ outcome: tag, cards: '', time: null }] })
  await expect(status(page)).toHaveText('1판 형식을 확인하세요.')
  await expect(page.locator('img[src="x"]')).toHaveCount(0)
})
