import { useI18n } from '../i18n/useI18n.ts'
import { MoveButton } from './MoveButton.tsx'

/** 떠 있는 창이 읽을 로드 판을 가리는 동안에만 보인다. 그동안 세션은 기록도 확인 요청도 하지 않는다. */
export function OverlapWarning() {
  const { t } = useI18n()
  return (
    <div className="float-panel" role="alert">
      <p>{t.floating.covered}</p>
      <MoveButton />
    </div>
  )
}
