import { useId } from 'react'
import type { Locale, Settings } from '@scoreboard/core'
import { useServices, useSettings } from '../../app/ServicesContext.ts'
import { MARK_LETTERS } from '../../components/markLetters.ts'
import { features } from '../../features.ts'
import { LOCALE_NAMES } from '../../i18n/localeNames.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { Link } from '../../router.tsx'
import { CaptureSection } from './CaptureSection.tsx'
import { DataSection } from './DataSection.tsx'
import { Switch } from './Switch.tsx'
import './settings.css'

const MARK_STYLES = ['latin', 'hanzi'] as const

export function SettingsScreen() {
  const { t } = useI18n()
  const words = t.settings
  const { settings: store } = useServices()
  const settings = useSettings()
  const name = useId()
  // 화면에는 바로 반영된다. 기기에 저장하지 못해도 이번 실행에서는 그대로 쓴다.
  const update = (patch: Partial<Settings>) => void store.update(patch).catch(() => {})
  const canVibrate = typeof navigator.vibrate === 'function'

  return (
    <AppShell title={words.title} records>
      <div className="settings">
        <section className="panel settings-section" aria-labelledby={`${name}-display`}>
          <h2 id={`${name}-display`}>{words.display}</h2>
          <fieldset className="settings-choices">
            <legend>{words.language}</legend>
            {(Object.keys(LOCALE_NAMES) as Locale[]).map((locale) => (
              <label key={locale} className="settings-choice">
                <input type="radio" name={`${name}-locale`} checked={settings.locale === locale} onChange={() => update({ locale })} />
                <span lang={locale}>{LOCALE_NAMES[locale]}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="settings-choices">
            <legend>{words.markStyle}</legend>
            {MARK_STYLES.map((markStyle) => (
              <label key={markStyle} className="settings-choice">
                <input type="radio" name={`${name}-mark`} checked={settings.markStyle === markStyle} onChange={() => update({ markStyle })} />
                <span>{Object.values(MARK_LETTERS[markStyle]).join(' / ')}</span>
              </label>
            ))}
          </fieldset>
        </section>

        <section className="panel settings-section" aria-labelledby={`${name}-input`}>
          <h2 id={`${name}-input`}>{words.input}</h2>
          {canVibrate && <Switch label={words.haptics} hint={words.hapticsHint} checked={settings.haptics} onChange={(haptics) => update({ haptics })} />}
          <Switch label={words.leftHanded} hint={words.leftHandedHint} checked={settings.leftHanded} onChange={(leftHanded) => update({ leftHanded })} />
          {/* 휴대폰에도 물리 키보드를 연결할 수 있으므로 숨기지 않는다. */}
          <Switch label={words.shortcuts} hint={words.shortcutsHint} checked={settings.shortcutsEnabled} onChange={(shortcutsEnabled) => update({ shortcutsEnabled })} />
        </section>

        {features.capture && <CaptureSection />}

        <DataSection />

        <nav className="panel settings-section" aria-label={features.account ? words.links : words.guide}>
          <ul className="settings-links">
            {features.account && (
              <li>
                <Link to="/account">{words.account}</Link>
              </li>
            )}
            <li>
              <Link to="/about">{words.guide}</Link>
            </li>
            <li>
              <Link to="/terms">{t.common.footer.terms}</Link>
            </li>
            <li>
              <Link to="/privacy">{t.common.footer.privacy}</Link>
            </li>
          </ul>
        </nav>
      </div>
    </AppShell>
  )
}
