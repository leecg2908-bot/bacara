// P6-T1.3. 검토가 끝난 문구를 넣을 때 지켜야 할 규칙. 검토 전에는 초안 표시가 보여야 한다.
// 초안이 남아 있으면 배포할 수 없다는 것은 scripts/release-guard.test.mjs가 확인한다.
import { describe, expect, it } from 'vitest'
import { LEGAL } from './legal/index.ts'

const languages = Object.entries(LEGAL)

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

  it('빈 조항과 자리표시자가 없다', () => {
    for (const { locale, sections } of texts) {
      for (const { title, paragraphs } of sections) {
        expect(title.trim(), locale).not.toBe('')
        expect(paragraphs.length, `${locale} ${title}`).toBeGreaterThan(0)
        expect(paragraphs.join(), `${locale} ${title}`).not.toMatch(/TODO|TBD|OO|○○|\[.*\]|\{.*\}|[Ll]orem/)
      }
    }
  })
})
