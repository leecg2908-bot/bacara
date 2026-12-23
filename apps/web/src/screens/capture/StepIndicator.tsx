import { useI18n } from '../../i18n/useI18n.ts'

interface StepIndicatorProps {
  /** 지금 단계. 모두 끝나고 자동 기록 중이면 null */
  current: 1 | 2 | 3 | null
  /** 화면을 고르는 동안에는 다른 단계로 가지 못한다. */
  disabled: boolean
  onPick: () => void
  onPlace: () => void
}

export function StepIndicator({ current, disabled, onPick, onPlace }: StepIndicatorProps) {
  const { t } = useI18n()
  const words = t.capture.steps
  const steps = [
    { name: words.pick, goBack: onPick },
    { name: words.place, goBack: onPlace },
    { name: words.check, goBack: null },
  ]
  return (
    <ol className="capture-steps" aria-label={words.label}>
      {steps.map(({ name, goBack }, index) => {
        const isDone = current === null || index + 1 < current
        const label = (
          <>
            <span className="capture-step-mark" aria-hidden="true">
              {isDone ? (
                <svg viewBox="0 0 16 16">
                  <path d="M3.5 8.5l3 3l6-7" />
                </svg>
              ) : (
                index + 1
              )}
            </span>
            <span>
              {name}
              {isDone && <span className="visually-hidden"> {words.done}</span>}
            </span>
          </>
        )
        return (
          <li key={name} data-done={isDone || undefined} aria-current={index + 1 === current ? 'step' : undefined}>
            {isDone && goBack && current !== null ? (
              <button type="button" className="capture-step" disabled={disabled} onClick={goBack}>
                {label}
              </button>
            ) : (
              <span className="capture-step">{label}</span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
