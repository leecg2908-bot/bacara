// P6-T1.3. 검토가 끝난 문구를 넣을 때 지켜야 할 규칙. 검토 전에는 초안 표시가 보여야 한다.
// 초안이 남아 있으면 배포할 수 없다는 것은 scripts/release-guard.test.mjs가 확인한다.
import { describe, expect, it } from 'vitest'
import { LEGAL, legalFor } from './legal/index.ts'

describe.each([
  ['현재 빌드(LEGAL)', LEGAL, null],
  ['1차 선출시(수동 기록판, capture: false)', legalFor({ capture: false }), false],
  ['자동 인식 포함(capture: true)', legalFor({ capture: true }), true],
] as const)('%s', (_, set, capture) => {
  const languages = Object.entries(set)

  describe.each(['terms', 'privacy'] as const)('%s', (key) => {
    const texts = languages.map(([locale, documents]) => ({ locale, ...documents[key] }))
    const [first] = texts

    it('3개 언어의 상태, 시행일, 조항의 수와 순서가 같다', () => {
      expect(languages.map(([locale]) => locale)).toEqual(['ko', 'en', 'zh-Hans'])
      for (const text of texts) {
        expect({ status: text.status, date: text.effectiveDate, sections: text.sections.map(({ id }) => id) }, text.locale).toEqual({ status: first!.status, date: first!.effectiveDate, sections: first!.sections.map(({ id }) => id) })
      }
    })

    it('검토를 마쳤으면 시행일이 있고 "정하지 않은 것"이 남아 있지 않다. 초안이면 시행일을 적지 않는다', () => {
      for (const { locale, status, effectiveDate, sections } of texts) {
        if (status === 'reviewed') {
          expect(effectiveDate, locale).toMatch(/^\d{4}-\d{2}-\d{2}$/)
          expect(sections.map(({ id }) => id), locale).not.toContain('pending')
        } else expect(effectiveDate, locale).toBeNull()
      }
    })

    it('빈 조항과 자리표시자가 없고 번호가 차례대로 이어진다', () => {
      for (const { locale, sections } of texts) {
        for (const [index, { title, paragraphs }] of sections.entries()) {
          expect(title.trim(), locale).toMatch(new RegExp(`^${index + 1}\\. `))
          expect(paragraphs.length, `${locale} ${title}`).toBeGreaterThan(0)
          expect(paragraphs.join(), `${locale} ${title}`).not.toMatch(/TODO|TBD|OO|○○|\[.*\]|\{.*\}|[Ll]orem/)
        }
      }
    })
  })

  if (capture !== null) {
    it('자동 인식 포함 여부와 개인정보처리방침의 화면 이미지 조항이 일치한다', () => {
      for (const [locale, documents] of languages) {
        expect(documents.privacy.sections.some(({ id }) => id === 'screen'), locale).toBe(capture)
      }
    })
  }
})
