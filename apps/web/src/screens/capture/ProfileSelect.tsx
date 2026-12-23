import { useId } from 'react'
import type { ScreenProfile } from '@scoreboard/vision'
import { useI18n } from '../../i18n/useI18n.ts'

interface ProfileSelectProps {
  profiles: readonly ScreenProfile[]
  value: ScreenProfile | undefined
  onChange: (profileId: string) => void
}

export function ProfileSelect({ profiles, value, onChange }: ProfileSelectProps) {
  const { t, format } = useI18n()
  const words = t.capture.profile
  const id = useId()
  return (
    <section className="panel capture-section">
      <div className="capture-field">
        <label htmlFor={id}>{words.label}</label>
        <select id={id} className="capture-select" value={value?.id} aria-describedby={value?.enabled ? `${id}-hint` : undefined} onChange={(event) => onChange(event.target.value)}>
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id} disabled={!profile.enabled}>
              {profile.name} · {profile.enabled ? words[profile.status] : words.off}
            </option>
          ))}
        </select>
      </div>
      {value?.enabled && (
        <div id={`${id}-hint`} className="capture-hint">
          <p className="muted">{format(words.reads, { columns: value.columns })}</p>
          {value.status === 'experimental' && <p>{words.experimentalHint}</p>}
        </div>
      )}
    </section>
  )
}
