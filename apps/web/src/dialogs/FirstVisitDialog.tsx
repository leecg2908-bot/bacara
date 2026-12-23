import type { Locale } from '@scoreboard/core'
import { useServices } from '../app/ServicesContext.ts'
import { LOCALE_NAMES } from '../i18n/localeNames.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { Link } from '../router.tsx'
import { AGE_REQUIREMENT } from './ageRequirement.ts'
import { Dialog } from './Dialog.tsx'

/** M-01. 확인하기 전에는 닫을 수 없다. */
export function FirstVisitDialog() {
  const { t, format, locale } = useI18n()
  const { settings } = useServices()
  const age = { age: AGE_REQUIREMENT.minimum }
  // 저장에 실패해도 화면의 값은 바뀐다. 다음에 열 때 한 번 더 묻는 것으로 충분하다.
  const update = (patch: Parameters<typeof settings.update>[0]) => void settings.update(patch).catch(() => {})
  return (
    <Dialog title={t.board.welcome.title} isInstant>
      <fieldset className="choices">
        <legend>{t.board.welcome.language}</legend>
        {(Object.keys(LOCALE_NAMES) as Locale[]).map((item) => (
          <label key={item} lang={item}>
            <input type="radio" name="welcome-locale" checked={item === locale} onChange={() => update({ locale: item })} />
            {LOCALE_NAMES[item]}
          </label>
        ))}
      </fieldset>
      <p>{t.board.welcome.purpose}</p>
      <p>{t.board.welcome.predictionNotice}</p>
      <p>{format(t.board.welcome.age, age)}</p>
      <p className="dialog-links">
        <Link to="/about">{t.common.footer.about}</Link>
        <Link to="/terms">{t.common.footer.terms}</Link>
        <Link to="/privacy">{t.common.footer.privacy}</Link>
      </p>
      <button type="button" className="button button-primary" onClick={() => update({ onboardingAcceptedAt: Date.now() })}>
        {format(t.board.welcome.accept, age)}
      </button>
    </Dialog>
  )
}
