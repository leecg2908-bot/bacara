import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defineMessages } from './define.ts'
import { dictionaries, formatMessage } from './dictionary.ts'

const LOCALES = ['ko', 'en', 'zh-Hans'] as const

/** { 'board.undo': '되돌리기' }처럼 편다. */
function flatten(value: object, prefix = ''): Array<[string, string]> {
  return Object.entries(value).flatMap(([key, item]) =>
    typeof item === 'string' ? [[prefix + key, item] as [string, string]] : flatten(item as object, `${prefix}${key}.`),
  )
}
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()

describe('사전', () => {
  const korean = new Map(flatten(dictionaries.ko))

  it.each(LOCALES)('%s는 한국어와 키와 자리표시자가 같고 빈 문구가 없다', (locale) => {
    const messages = flatten(dictionaries[locale])
    expect(messages.map(([key]) => key).sort()).toEqual([...korean.keys()].sort())
    for (const [key, text] of messages) {
      expect(text.trim(), key).not.toBe('')
      expect(placeholders(text), key).toEqual(placeholders(korean.get(key) ?? ''))
    }
  })

  it.each([['ko', 'values-ko'], ['en', 'values'], ['zh-Hans', 'values-b+zh+Hans']] as const)('%s의 앱 이름은 안드로이드의 설정에 나오는 이름과 같다', (locale, folder) => {
    const strings = readFileSync(join(import.meta.dirname, '../../../android/app/src/main/res', folder, 'strings.xml'), 'utf8')
    expect(strings).toContain(`<string name="app_name">${dictionaries[locale].common.appName}</string>`)
  })

  it('홈 화면에 설치할 때의 이름과 설명도 언어마다 있다', () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '../../public/manifest.webmanifest'), 'utf8'))
    expect(manifest).toMatchObject({ lang: 'ko', name: dictionaries.ko.common.appName })
    for (const key of ['name_localized', 'short_name_localized', 'description_localized']) {
      expect(Object.keys(manifest[key]), key).toEqual(['en', 'zh-Hans'])
      for (const text of Object.values(manifest[key])) expect(text, key).not.toMatch(/[가-힣]/)
    }
    for (const locale of ['en', 'zh-Hans'] as const) expect(manifest.name_localized[locale]).toBe(dictionaries[locale].common.appName)
  })

  it('번역하지 않고 남겨 둔 문구가 없다', () => {
    for (const [key, text] of flatten(dictionaries.en)) expect(text, key).not.toMatch(/[가-힣]/)
    for (const [key, text] of flatten(dictionaries['zh-Hans'])) expect(text, key).not.toMatch(/[가-힣]/)
  })

  it('영어 문구는 1판일 때도 어색하지 않게 수를 뒤에 적는다', () => {
    const found = flatten(dictionaries.en).filter(([, text]) => /\{(?!limit|columns)\w+\} (more )?(rounds|marks|are)\b/.test(text))
    expect(found).toEqual([])
  })

  // 고지문은 "예측하지 않습니다"처럼 이 말을 부정하려고 써야 하므로 notice로 끝나는 키만 예외다.
  // prediction.*은 실험 기능(09-prediction-design.md)의 문구라 예외다. 단, 이 예외를 쓰려면 고지 키(prediction.notice)가 있어야 한다.
  it.each(LOCALES)('%s에는 예측, 추천, 승률을 뜻하는 표현이 고지문 밖에 없다', (locale) => {
    const banned = /예측|추천|유리|승률|적중|확률|베팅하|predict|recommend|odds|win rate|probabilit|best bet|预测|推荐|胜率|概率|有利|命中/i
    const exempt = (key: string) => /notice$/i.test(key) || key.startsWith('prediction.')
    const found = flatten(dictionaries[locale]).filter(([key, text]) => !exempt(key) && banned.test(text))
    expect(found).toEqual([])
    expect(flatten(dictionaries[locale]).some(([key]) => key === 'prediction.notice')).toBe(true)
  })
})

// 실행이 아니라 타입 검사(tsc -b)가 확인한다. 오류가 나지 않으면 @ts-expect-error가 실패한다.
it('한 언어에서 키를 빼거나 더하면 타입 오류가 난다', () => {
  defineMessages({ ko: { a: '가', b: { c: '나' } }, en: { a: 'a', b: { c: 'b' } }, 'zh-Hans': { a: '一', b: { c: '二' } } })
  // @ts-expect-error 영어에 b.c가 없다
  defineMessages({ ko: { a: '가', b: { c: '나' } }, en: { a: 'a', b: {} }, 'zh-Hans': { a: '一', b: { c: '二' } } })
  // @ts-expect-error 중국어가 통째로 없다
  defineMessages({ ko: { a: '가' }, en: { a: 'a' } })
  // @ts-expect-error 한국어에 없는 키가 있다
  defineMessages({ ko: { a: '가' }, en: { a: 'a', extra: 'x' }, 'zh-Hans': { a: '一' } })
})

describe('formatMessage', () => {
  it('자리표시자를 채운다', () => {
    expect(formatMessage('{count}판, {name}', { count: 3, name: '슈' })).toBe('3판, 슈')
  })
  it('값이 없으면 자리표시자를 그대로 남긴다', () => {
    expect(formatMessage('{count}판', {})).toBe('{count}판')
  })
})

it('컴포넌트에 한국어나 중국어 문구를 직접 쓰지 않는다', () => {
  const root = join(import.meta.dirname, '..')
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (path) => /\.tsx$/.test(path) && !/\.test\.tsx$/.test(path) && !/^(dev|demo|i18n)\//.test(path),
  )
  const found = files.flatMap((path) =>
    readFileSync(join(root, path), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map((line, index) => [`${path}:${index + 1}`, line.replace(/\/\/.*$/, '')] as const)
      // 개발자만 보는 예외 문구는 사용자에게 보이지 않는다.
      .filter(([, line]) => /[가-힣一-鿿]/.test(line) && !line.includes('new Error(')),
  )
  expect(found).toEqual([])
})
