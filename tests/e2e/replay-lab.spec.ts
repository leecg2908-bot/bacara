// 복기실(replay-lab). 서버 없이 HTML 한 파일로 열어, 합성한 로드 판의 사진과 영상을 사용자가 고른 것처럼 넣는다.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { byKeyboard, expectAccessible, expectNoHorizontalOverflow } from './helpers.ts'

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
  await expect(info(page)).toHaveText('재생이 중지되어 한 번만 읽었습니다. 이 화면을 읽으려면 현재 판독을 누르세요.')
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

test('앞선 시점이나 다른 영상의 결과를 기록에 섞지 않는다', async ({ page }) => {
  await pick(page, 'lab.webm')
  await found(page, 41, SEQUENCE.slice(0, 41))
  const seek = page.getByLabel('영상 시점')
  await seek.fill('3')
  await expect.poll(async () => (await film(page)).time).toBe(3)
  await button(page, '플레이어 P').click()
  await expect(page.locator('#roundInfo')).toHaveText('1판 · 플레이어 · 관측 0:03')

  await seek.fill('1')
  await expect.poll(async () => (await film(page)).time).toBe(1)
  await button(page, '플레이어 P').click()
  await expect(status(page)).toHaveText('마지막 기록보다 앞선 시점입니다. 영상을 앞으로 이동하세요.')
  await pick(page, 'no-length.webm')
  await expect(status(page)).toContainText('찾은 로드 판 위치')
  await button(page, '플레이어 P').click()
  await expect(status(page)).toHaveText('다른 영상의 기록입니다. 새 슈를 시작하세요.')
  await count(page, 1)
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

  await screen.dragTo(screen, { sourcePosition: { x: 5, y: 5 }, targetPosition: { x: 60, y: 40 } })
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

const openAll = (page: Page) => page.evaluate(() => document.querySelectorAll('details').forEach((one) => (one.open = true)))
const side = (page: Page, name: string) => page.getByRole('slider', { name, exact: true })

/** 브라우저에서 그린 그림을 사용자가 고른 사진처럼 연다. */
async function pickDrawn(page: Page, draw: (sources: string[]) => Promise<string>) {
  const sources = ['41.png', '44.png'].map((name) => `data:image/png;base64,${readFileSync(at(name)).toString('base64')}`)
  const drawn = await page.evaluate(draw, sources)
  await page.locator('#file').setInputFiles({ name: 'drawn.png', mimeType: 'image/png', buffer: Buffer.from(drawn.slice(drawn.indexOf(',') + 1), 'base64') })
}

/** 화면 공유를 41판 사진으로 대신한다. window.cover로 가리는 방법을 바꾼다. */
async function shareBoard(page: Page, cover: 'none' | 'all' | 'blink') {
  await page.evaluate(async ([source, first]) => {
    const image = Object.assign(new Image(), { src: `data:image/png;base64,${source}` })
    await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
    const state = Object.assign(window, { cover: first })
    setInterval(() => {
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(image, 0, 0)
      context.fillStyle = '#345'
      if (state.cover === 'all') context.fillRect(0, 0, canvas.width, canvas.height)
      if (state.cover === 'blink' && Math.floor(performance.now() / 1000) % 2) context.fillRect(60, 150, 200, 120)
    }, 50)
    Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia: async () => canvas.captureStream(20) } })
  }, [readFileSync(at('41.png')).toString('base64'), cover] as const)
  await button(page, '화면 공유').click()
}

/** 화면 낭독기가 읽을 글을 seconds초 동안 모은다. 같은 글을 다시 넣은 것도 센다. */
const heard = (page: Page, seconds: number) =>
  page.evaluate(async (wait) => {
    const said: string[] = []
    const observer = new MutationObserver((changes) => {
      for (const region of new Set(changes.map(({ target }) => (target instanceof Element ? target : target.parentElement)?.closest('[role=status]')))) {
        if (region && region.ariaLive !== 'off') said.push(region.textContent)
      }
    })
    observer.observe(document.body, { childList: true, characterData: true, subtree: true })
    await new Promise((resolve) => setTimeout(resolve, wait * 1000))
    observer.disconnect()
    return said
  }, seconds)

test('화면보다 먼저 입력한 판이 있으면 자동 판독이 그 까닭을 바꾸지 않고 보여 준다', async ({ page }) => {
  await record(page, `${SEQUENCE}P`)
  await pick(page, 'lab.webm')
  const early = '화면의 판이 기록보다 적습니다. 영상을 되돌렸거나 먼저 입력한 판이 있는지, 새 슈를 시작했는지 확인하세요.'
  await page.getByLabel('재생 중 자동 판독').check()
  await button(page, '재생').click()
  await expect(info(page)).toHaveText(early)
  const texts = await info(page).evaluate(async (one) => {
    const changes: Array<string | null> = []
    new MutationObserver(() => changes.push(one.textContent)).observe(one, { childList: true, characterData: true, subtree: true })
    await new Promise((resolve) => document.querySelector('video')?.addEventListener('pause', resolve))
    await new Promise((resolve) => setTimeout(resolve, 100))
    return changes
  })
  expect(texts).toEqual([])
  await expect(info(page)).toHaveText(early)
})

test('자동 찾기가 실패해도 직접 가리켜 읽으면 찾지 못했다는 안내가 남지 않는다', async ({ page }) => {
  await shareBoard(page, 'all')
  await expect(status(page)).toContainText('대로를 찾지 못했습니다.')
  await page.evaluate(() => Object.assign(window, { cover: 'none' }))
  // 공유한 화면은 늦게 바뀐다. 가린 색이 걷힌 뒤에 드래그해야 그 화면을 읽는다.
  await expect.poll(() => page.evaluate(() => {
    const context = Object.assign(document.createElement('canvas'), { width: 64, height: 36 }).getContext('2d')
    const video = document.querySelector('video')
    if (!context || !video) return 0
    context.drawImage(video, 0, 0, 64, 36)
    return new Set(context.getImageData(0, 0, 64, 36).data).size
  })).toBeGreaterThan(20)
  const screen = page.locator('#roi')
  const { width, height } = (await screen.boundingBox())!
  const scale = Math.min(width / 640, height / 360)
  const spot = (x: number, y: number) => ({ x: (width - 640 * scale) / 2 + x * scale, y: (height - 360 * scale) / 2 + y * scale })
  await screen.dragTo(screen, { sourcePosition: spot(28, 137), targetPosition: spot(620, 312) })
  await found(page, 41, SEQUENCE.slice(0, 41))
  await expect(status(page)).toHaveText('찾은 로드 판 위치와 판독 결과를 대조하세요. 필요하면 위치를 다시 지정하세요.')
  await expect(status(page)).not.toHaveClass(/warn/)
})

test.describe('접근성', () => {
  test('axe 위반이 없다', async ({ page }) => {
    await expectAccessible(page)
    await button(page, '원본 기록 44판').click()
    await openAll(page)
    await ball(page, 10).click()
    await expectAccessible(page)
    await button(page, '새 슈').click()
    await pick(page, '41.png')
    await found(page, 41, SEQUENCE.slice(0, 41))
    await expectAccessible(page)
    await page.getByLabel('화면 종류').selectOption('bead')
    await expectAccessible(page)
  })

  test('아직 복기하지 않은 구슬도 글자가 또렷하다', async ({ page }) => {
    await button(page, '원본 기록 44판').click()
    // 첫 판을 고르면 세 색이 모두 뒤에 남는다. axe는 반투명한 구슬을 판단하지 않고 넘긴다.
    await ball(page, 1).click()
    const contrasts = await page.locator('.ball.future').evaluateAll((balls) => {
      const numbers = (color: string) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
      const light = (color: number[]) => {
        const [red = 0, green = 0, blue = 0] = color.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
      }
      return balls.map((one) => {
        const style = getComputedStyle(one)
        const behind = numbers(getComputedStyle(one.closest('article')!).backgroundColor)
        const seen = (color: string) => light(numbers(color).map((value, index) => value * Number(style.opacity) + (behind[index] ?? 0) * (1 - Number(style.opacity))))
        const [high = 0, low = 0] = [seen(style.color), seen(style.backgroundColor)].sort((a, b) => b - a)
        return (high + 0.05) / (low + 0.05)
      })
    })
    expect(contrasts).toHaveLength(43)
    expect(Math.min(...contrasts)).toBeGreaterThanOrEqual(4.5)
  })

  test('드래그하지 않고 키보드로 구슬판의 위치를 맞춘다', async ({ page }) => {
    const { press, go } = byKeyboard(page)
    // 400×300 그림의 (50, 60)부터 30px 칸으로 6열을 그린다.
    await pickDrawn(page, async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 300 })
      const context = canvas.getContext('2d')!
      context.fillStyle = '#fff'
      context.fillRect(0, 0, 400, 300)
      ;[...'BPTBBPPB'].forEach((letter, index) => {
        context.fillStyle = { B: '#d02030', P: '#2060d0', T: '#109050' }[letter]!
        context.beginPath()
        context.arc(65 + Math.floor(index / 6) * 30, 75 + (index % 6) * 30, 12, 0, 7)
        context.fill()
      })
      return canvas.toDataURL()
    })
    // 대로가 없는 그림이라 자동으로 찾지 못하면, 직접 맞추는 자리를 열어 보여 준다.
    await expect(status(page)).toContainText('대로를 찾지 못했습니다.')
    await expect(side(page, '왼쪽')).toBeVisible()
    await page.getByLabel('화면 종류').selectOption('bead')
    await page.getByLabel('열 수').fill('6')

    const move = async (name: string, keys: Record<string, number>) => {
      await go(side(page, name))
      for (const [key, times] of Object.entries(keys)) for (let count = 0; count < times; count += 1) await page.keyboard.press(key)
    }
    await move('왼쪽', { PageUp: 1, ArrowRight: 10 })
    await move('위', { PageUp: 2 })
    await move('오른쪽', { PageDown: 4, ArrowLeft: 10 })
    await move('아래', { PageDown: 2 })
    expect(await Promise.all(['왼쪽', '위', '오른쪽', '아래'].map((name) => side(page, name).inputValue()))).toEqual(['50', '60', '230', '240'])
    await found(page, 8, 'BPTBBPPB')
    await press(button(page, '확인 후 추가'))
    await count(page, 8)
  })

  test('한 변이 맞은편 변을 넘지 않고, 1화소씩 어긋난 자리를 바로잡을 수 있다', async ({ page }) => {
    await pick(page, '41.png')
    await found(page, 41, SEQUENCE.slice(0, 41))
    await openAll(page)
    const [left, right] = [side(page, '왼쪽'), side(page, '오른쪽')]
    const start = Number(await left.inputValue())
    await left.focus()
    for (let step = 0; step < 6; step += 1) await page.keyboard.press('ArrowRight')
    await expect(left).toHaveValue(String(start + 6))
    await expect(button(page, '확인 후 추가')).toBeDisabled()
    for (let step = 0; step < 6; step += 1) await page.keyboard.press('ArrowLeft')
    await found(page, 41, SEQUENCE.slice(0, 41))
    await page.keyboard.press('End')
    expect(Number(await left.inputValue())).toBe(Number(await right.inputValue()) - 8)
  })

  test('조금 어긋나게 끌어도 가까운 로드 판에 맞춘다', async ({ page }) => {
    await pick(page, '41.png')
    await found(page, 41, SEQUENCE.slice(0, 41))
    const sides = () => Promise.all(['왼쪽', '위', '오른쪽', '아래'].map((name) => side(page, name).inputValue().then(Number)))
    await openAll(page)
    const [left = 0, top = 0, right = 0, bottom = 0] = await sides()
    const screen = page.locator('#roi')
    const { width, height } = (await screen.boundingBox())!
    const scale = Math.min(width / 640, height / 360)
    const spot = (x: number, y: number) => ({ x: (width - 640 * scale) / 2 + x * scale, y: (height - 360 * scale) / 2 + y * scale })
    await screen.dragTo(screen, { sourcePosition: spot(left + 9, top - 7), targetPosition: spot(right + 8, bottom + 9) })
    await found(page, 41, SEQUENCE.slice(0, 41))
    expect(await sides()).toEqual([left, top, right, bottom])
  })

  test('로드 판이 둘이면 키보드로 가리킨 쪽을 찾는다', async ({ page }) => {
    await pickDrawn(page, async (sources) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 720 })
      for (const [index, source] of sources.entries()) {
        const image = Object.assign(new Image(), { src: source })
        await image.decode()
        canvas.getContext('2d')?.drawImage(image, 0, index * 360)
      }
      return canvas.toDataURL()
    })
    await found(page, 41, SEQUENCE.slice(0, 41))
    await openAll(page)
    await side(page, '아래').focus()
    await page.keyboard.press('End')
    await side(page, '위').focus()
    for (let step = 0; step < 5; step += 1) await page.keyboard.press('PageUp')
    await byKeyboard(page).go(side(page, '오른쪽'))
    await button(page, '대로 자동 찾기').focus()
    await page.keyboard.press('Enter')
    await found(page, 44, SEQUENCE)
  })

  test('구슬판은 Tab 한 번으로 지나고, 방향키로 옮기며, 고른 판을 알린다', async ({ page }) => {
    const { go, press } = byKeyboard(page)
    await button(page, '원본 기록 44판').click()
    await page.getByLabel('결과 일괄 입력').focus()
    await go(ball(page, 44))
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('복기할 판')).toBeFocused()

    await go(ball(page, 44))
    const said = heard(page, 1)
    await page.keyboard.press('ArrowLeft')
    await expect(ball(page, 38)).toBeFocused()
    await expect(ball(page, 38)).toHaveAttribute('aria-current', 'true')
    await expect(page.locator('.ball[aria-current]')).toHaveCount(1)
    expect((await said).join()).toContain('38판 · ')
    // 고른 표시와 초점 표시를 구분할 수 있어야 한다.
    await go(ball(page, 38))
    await page.keyboard.press('Home')
    await expect(ball(page, 1)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(ball(page, 1)).toBeFocused()
    await page.getByLabel('복기할 판').focus()
    expect(await ball(page, 1).evaluate((one) => getComputedStyle(one).outlineStyle)).toBe('none')

    // 뒤에 있던 구슬을 눌러도 그 자리에 남는다.
    await ball(page, 20).focus()
    await page.keyboard.press('Enter')
    await expect(ball(page, 20)).toBeFocused()
    await press(button(page, '최신 판'))
    await expect(page.locator('#position')).toHaveText('44 / 44판')
  })

  test('더 누를 수 없게 된 버튼도 초점을 잃지 않는다', async ({ page }) => {
    const { go } = byKeyboard(page)
    const keeps = async (name: string, presses: number) => {
      await go(button(page, name))
      for (let count = 0; count < presses; count += 1) await page.keyboard.press('Enter')
      // 막힌 버튼은 다음 화면을 그릴 때 초점을 잃는다.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await expect(button(page, name)).toBeFocused()
      await expect(button(page, name)).toBeDisabled()
    }
    await pick(page, '41.png')
    await found(page, 41, SEQUENCE.slice(0, 41))
    await keeps('확인 후 추가', 2)
    await count(page, 41)
    await keeps('되돌리기', 2)
    await count(page, 0)
    await record(page, 'BP')
    await keeps('이전', 4)
    await expect(page.locator('#position')).toHaveText('0 / 2판')
    await keeps('다음', 4)
    await expect(page.locator('#position')).toHaveText('2 / 2판')
    await keeps('연결 종료', 2)

    await page.locator('#load').setInputFiles(join(LAB, 'backup.json'))
    await go(button(page, '취소'))
    await page.keyboard.press('Enter')
    await expect(page.locator('#load')).toBeFocused()
  })

  test('스스로 읽을 때는 새 결과만 화면 낭독기에 알린다', async ({ page }) => {
    await shareBoard(page, 'all')
    await expect(status(page)).toContainText('대로를 찾지 못했습니다.')
    await page.getByLabel('재생 중 자동 판독').check()
    // 자동 판독은 0.45초마다 돈다.
    expect(await heard(page, 2)).toEqual([])

    await page.evaluate(() => Object.assign(window, { cover: 'none' }))
    await found(page, 41, SEQUENCE.slice(0, 41))
    await page.evaluate(() => Object.assign(window, { cover: 'blink' }))
    expect(await heard(page, 4)).toEqual([])
  })

  test('스스로 읽다가 알리지 않고 적어 둔 문제라도 직접 누르면 알린다', async ({ page }) => {
    await shareBoard(page, 'none')
    await page.getByLabel('재생 중 자동 판독').check()
    await found(page, 41, SEQUENCE.slice(0, 41))
    // 공유한 화면은 늦게 바뀐다. 한 번만 가려야 이 글이 나온 뒤로는 가려진 화면만 읽는다.
    await page.evaluate(() => Object.assign(window, { cover: 'all' }))
    await expect(info(page)).toContainText('집계나 칸이 불명확합니다.')
    const said = heard(page, 1)
    await button(page, '현재 판독').click()
    expect((await said).join()).toContain('집계나 칸이 불명확합니다.')
  })

  const ZOOMS = [
    // PC 1280×800을 200%로 확대하면 640×400이다.
    { name: 'PC 200% 확대', size: { width: 640, height: 400 }, text: 1 },
    { name: '휴대폰', size: { width: 360, height: 740 }, text: 1 },
    { name: '휴대폰 글자 크기 200%', size: { width: 360, height: 740 }, text: 2 },
  ]
  for (const { name, size, text } of ZOOMS) {
    test(`넘치거나 가리는 것이 없고 누르는 영역이 44px 이상이다: ${name}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'phone', '화면 크기를 직접 정하므로 한 번만 확인한다')
      await page.setViewportSize(size)
      const letters = () => status(page).evaluate((one) => parseFloat(getComputedStyle(one).fontSize))
      const usual = await letters()
      await page.evaluate((scale) => (document.documentElement.style.fontSize = `${scale * 100}%`), text)
      expect(await letters()).toBe(usual * text)
      await pick(page, '41.png')
      await found(page, 41, SEQUENCE.slice(0, 41))
      await button(page, '확인 후 추가').click()
      await openAll(page)
      await expectNoHorizontalOverflow(page)
      const wrong = await page.locator('button, input, select, summary, a, .file, .check').evaluateAll((all) =>
        all.flatMap((one) => {
          if (!one.checkVisibility() || one.matches('.ball, .file input, .check input')) return []
          const { width, height, left, right } = one.getBoundingClientRect()
          const problem = width < 44 || height < 43.5 ? '작음' : left < 0 || right > innerWidth ? '화면 밖' : one.scrollWidth > one.clientWidth + 1 && one.matches('button, .file') ? '잘림' : ''
          return problem ? [`${problem}: ${one.id || one.textContent} ${Math.round(width)}×${Math.round(height)}`] : []
        }))
      expect(wrong).toEqual([])

      // 거꾸로 올라가면 새로 초점이 온 것이 화면 위쪽에 놓인다. 그 자리에 안내줄이 고정되어 있다.
      await page.locator('summary').last().focus()
      const hidden: string[] = []
      for (let step = 0; step < 60; step += 1) {
        await page.keyboard.press('Shift+Tab')
        const at = await page.evaluate(() => {
          const one = document.activeElement
          if (!one || one === document.body) return null
          const [box, bar] = [one.getBoundingClientRect(), document.querySelector('#status')!.getBoundingClientRect()]
          return { name: one.id || one.textContent, covered: (Math.min(box.bottom, bar.bottom) - Math.max(box.top, bar.top)) / box.height }
        })
        if (!at) break
        if (at.covered > 0.1) hidden.push(`${at.name} ${Math.round(at.covered * 100)}%`)
      }
      expect(hidden).toEqual([])
    })
  }
})
