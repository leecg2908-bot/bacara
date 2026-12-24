import { useId, useRef, useState } from 'react'
import type { Calibration } from '@scoreboard/vision'
import { useDevice, useReadable, useServices, useSettings } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'
import { Switch } from './Switch.tsx'

export function CaptureSection() {
  const { t } = useI18n()
  const words = t.settings
  const { settings: store, calibrations } = useServices()
  const settings = useSettings()
  const { canCapture } = useDevice()
  const hasAreas = useReadable(calibrations).length > 0
  const id = useId()
  // 마지막 영역을 지우자마자 구역이 사라지면 초점을 잃으므로, 한 번 보이면 화면을 나갈 때까지 둔다.
  const [stays] = useState(canCapture || hasAreas)
  if (!stays && !hasAreas) return null

  return (
    <section className="panel settings-section" aria-labelledby={id}>
      <h2 id={id}>{words.capture}</h2>
      {canCapture && (
        <Switch label={words.holdSound} hint={words.holdSoundHint} checked={settings.holdSound} onChange={(holdSound) => void store.update({ holdSound }).catch(() => {})} />
      )}
      <SavedAreas />
    </section>
  )
}

function SavedAreas() {
  const { t, format, dateTime } = useI18n()
  const words = t.settings
  const { android, calibrations, profiles: profileStore } = useServices()
  const areas = useReadable(calibrations)
  const profiles = useReadable(profileStore)
  const toast = useToast()
  const [failedId, setFailedId] = useState<string | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const nameOf = ({ profileId }: Calibration) => profiles.find((profile) => profile.id === profileId)?.name ?? profileId

  const restore = (area: Calibration) => {
    void calibrations.restore(area).catch(() => toast.show({ message: (android ? t.android : words).areaRestoreFailed }))
    // 누른 되돌리기 버튼이 사라진다. 그사이 화면을 옮겼으면 그 화면의 본문으로 간다.
    const target = title.current ?? document.getElementById('content')
    target?.focus()
  }

  const remove = async (area: Calibration, button: HTMLButtonElement, isKeyboard: boolean) => {
    setFailedId(null)
    // 지우면 누른 버튼이 사라지므로 초점을 옮길 곳을 먼저 정한다.
    const next = button.closest('li')?.nextElementSibling?.querySelector('button') ?? title.current
    try {
      await calibrations.remove(area.id)
    } catch {
      setFailedId(area.id)
      return
    }
    if (!isKeyboard) next?.focus()
    toast.show({
      message: format(words.areaRemoved, { name: nameOf(area), ...area.sourceSize }),
      onUndo: () => restore(area),
      onLeave: isKeyboard ? () => next?.focus() : undefined,
    })
  }

  return (
    <div className="settings-areas">
      <h3 ref={title} id={id} tabIndex={-1}>
        {words.areas}
      </h3>
      <p className="settings-hint">{areas.length === 0 ? words.noAreas : words.areasHint}</p>
      {areas.length > 0 && (
        <ul aria-labelledby={id}>
          {areas.map((area) => {
            const { width, height } = area.sourceSize
            const name = nameOf(area)
            return (
              <li key={area.id}>
                <div>
                  <p>{name}</p>
                  <p className="settings-hint">{format(words.areaDetail, { width, height, date: dateTime(area.savedAt) })}</p>
                  {failedId === area.id && (
                    <p className="settings-error" role="alert">
                      {words.areaFailed}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="button button-danger"
                  aria-label={format(words.removeAreaLabel, { name, width, height })}
                  // Enter를 누르고 있거나 두 번 클릭할 때, 초점이나 줄이 옮겨 온 다음 영역까지 지우지 않게 한다.
                  onKeyDown={(event) => event.repeat && event.preventDefault()}
                  onClick={(event) => event.detail < 2 && void remove(area, event.currentTarget, event.detail === 0)}
                >
                  {words.removeArea}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
