import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { MIN_CONFIDENCE } from '@scoreboard/vision'
import { useCapture, useServices } from '../app/ServicesContext.ts'
import { BeadStrip } from '../components/BeadStrip.tsx'
import { useCaptureErrorText } from '../components/useCaptureErrorText.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { navigate } from '../router.tsx'
import type { CaptureError } from '../state/types.ts'
import { useOpenApp } from './FloatingContext.ts'
import { MoveButton } from './MoveButton.tsx'

const SEARCH_EVERY_MS = 3000
const SHOWN_ROUNDS = 5

/** 라이브 앱 위에서 로드 판을 찾고 자동 기록을 시작한다. 고르거나 고칠 것이 있으면 앱의 화면 연결로 보낸다. */
export function FloatSetup() {
  const { t, format } = useI18n()
  const words = t.floating.setup
  const { capture } = useServices()
  const errorText = useCaptureErrorText()
  /** 시작하지 못한 이유와 그때의 판 순서 */
  const [failed, setFailed] = useState<{ error: CaptureError; rounds: string } | null>(null)
  const { state, sourceSize, region, isHandPlaced, isBlack, isCovered, board, candidates, problem, tiePlan, relation } = useCapture()
  const [winners] = candidates
  const isPlacing = state === 'calibrating'
  const isWaiting = !sourceSize || (isCovered && !region)

  // 읽었지만 순서를 알 수 없는 화면은 다시 찾아도 같다. 결과 확인에서는 칸을 고칠 수 있는 이유로 자리를 바꾸지 않는다.
  const isUnread = isPlacing ? !winners && problem !== 'scrolled' && problem !== 'too-many-ties' : problem === 'unreadable' || problem === 'too-small'
  const failures = useSearch(isUnread && region !== undefined && !isWaiting && !isBlack && !isHandPlaced)

  // 타이의 자리는 앱에서 정한다. 앱을 열었을 때 바로 정할 수 있게 결과 확인으로 넘긴다.
  const isPlaced = isPlacing && (winners !== undefined || tiePlan !== undefined) && !isCovered && !isBlack
  useEffect(() => {
    if (isPlaced) capture.confirmRegion()
  }, [isPlaced, capture])

  if (isBlack) return <Note text={t.capture.unsupported.black} />
  if (isWaiting) return <Note text={words.waiting} />
  // 처음 한 번은 세션이 찾았으므로 여기서 한 번 더 못 찾으면 두 번째다. 찾았지만 작거나 잘못 읽힌 칸이 있으면 창을 옮겨도 같다.
  if (region && (isCovered || (failures > 0 && problem !== 'no-match' && problem !== 'too-small'))) return <Note text={words.hidden} action={<MoveButton />} />
  if (problem && (isHandPlaced || !isUnread || failures > 0)) return <Note text={tiePlan ? words.askTies : words.problem[problem]} action={<OpenApp />} />
  if (isPlacing || !winners || !board) return <Note text={t.capture.place.searching} />
  if (relation === 'differs') return <Note text={words.differs} action={<OpenApp />} />
  if (candidates.length > 1) return <Note text={words.ambiguous} action={<OpenApp />} />
  if (board.minConfidence < MIN_CONFIDENCE) return <Note text={words.unsure} action={<OpenApp />} />

  const rounds = winners.join()
  const start = async () => {
    const error = await capture.confirmBoard(winners, 'continue')
    setFailed(error && { error, rounds })
    // 앱으로 돌아왔을 때 끝난 화면 연결 대신 기록판이 보이게 한다.
    if (!error) navigate('/', { replace: true })
  }
  // 그사이에 판이 바뀌었으면 새로 읽은 판부터 보여 준다.
  if (failed?.rounds === rounds) {
    // 이유가 두 줄이면 넓은 버튼까지 들어갈 자리가 없다.
    const retry = (
      <button type="button" className="button" onClick={() => void start()}>
        {t.common.save.retry}
      </button>
    )
    return <Note text={errorText(failed.error)} action={retry} />
  }
  const last = [...winners.keys()].slice(-SHOWN_ROUNDS)
  const begin = (
    <>
      {last.length > 0 && <BeadStrip sequences={[winners]} winners={winners} part={{ indexes: last }} />}
      <button type="button" className="button button-primary" onClick={() => void start()}>
        {t.capture.start.start}
      </button>
    </>
  )
  return <Note text={format(words.read, { count: winners.length })} action={begin} isReady />
}

/** 필요한 동안 로드 판을 되풀이해 찾는다. 돌려주는 값은 이어서 찾은 횟수다. */
function useSearch(isNeeded: boolean): number {
  const { capture } = useServices()
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!isNeeded) return
    let isOver = false
    const search = async () => {
      capture.adjustRegion()
      await capture.locate()
      if (isOver) return
      setCount((before) => before + 1)
      timer = setTimeout(() => void search(), SEARCH_EVERY_MS)
    }
    let timer = setTimeout(() => void search(), SEARCH_EVERY_MS)
    return () => {
      isOver = true
      clearTimeout(timer)
      setCount(0)
    }
  }, [isNeeded, capture])
  return count
}

/** 어떤 안내든 이 하나로 그려 글자만 바꾼다. 새로 끼워 넣은 글은 화면 낭독기가 읽지 않을 수 있다. */
function Note({ text, action, isReady = false }: { text: string; action?: ReactNode; isReady?: boolean }) {
  return (
    <div className={isReady ? 'float-panel float-ready' : 'float-panel'}>
      <p role="status">{text}</p>
      {action}
    </div>
  )
}

function OpenApp() {
  const { t } = useI18n()
  const openApp = useOpenApp()
  return (
    <button type="button" className="button" onClick={() => openApp('/capture')}>
      {t.floating.setup.openApp}
    </button>
  )
}
