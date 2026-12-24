import { useSync } from '../../app/ServicesContext.ts'
import { useSyncText } from './useSyncText.ts'

/** 동기화 상태. 1분마다 스스로 맞추는 것까지 읽으면 방해가 되므로, 화면 낭독기에는 누른 결과와 실패만 알린다. */
export function SyncText({ isAsked }: { isAsked: boolean }) {
  const text = useSyncText()
  const { state } = useSync()
  return <p aria-live={isAsked || state === 'failed' ? 'polite' : 'off'}>{text}</p>
}
