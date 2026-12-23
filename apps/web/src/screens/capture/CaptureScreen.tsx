import { useEffect, useRef, useState } from 'react'
import type { Round } from '@scoreboard/core'
import { useCapture, useDevice, useReadable, useServices } from '../../app/ServicesContext.ts'
import { CaptureStatus } from '../../components/CaptureStatus.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { useToast } from '../../layout/Toast.tsx'
import { navigate } from '../../router.tsx'
import type { StartMode } from '../../state/types.ts'
import { ActivePanel } from './ActivePanel.tsx'
import { BoardReview } from './BoardReview.tsx'
import { PlacePanel } from './PlacePanel.tsx'
import { ProfileSelect } from './ProfileSelect.tsx'
import { RegionEditor } from './RegionEditor.tsx'
import { PickMessage, ScreenPicker } from './ScreenPicker.tsx'
import type { PickState } from './ScreenPicker.tsx'
import { StartPanel } from './StartPanel.tsx'
import { StepIndicator } from './StepIndicator.tsx'
import { UnsupportedNotice } from './UnsupportedNotice.tsx'
import './capture.css'

type View = 'browser' | 'off' | 'pick' | 'black' | 'place' | 'check' | 'active'

const STEPS = { browser: 1, off: 1, pick: 1, black: 1, place: 2, check: 3, active: null } as const

/** S-02 화면 연결: 화면 선택 → 위치 맞추기 → 결과 확인 */
export function CaptureScreen() {
  const { t } = useI18n()
  const { capture } = useServices()
  const { canCapture } = useDevice()
  const { state, lostReason, isBlack } = useCapture()
  const { profiles, profile, setProfile } = useProfile()

  const view: View = !canCapture
    ? 'browser'
    : state === 'tracking' || state === 'hold'
      ? 'active'
      : !profile?.enabled
        ? 'off'
        : state === 'idle' || state === 'lost'
          ? 'pick'
          : isBlack
            ? 'black'
            : state === 'calibrating'
              ? 'place'
              : 'check'
  const { pick, select, finish } = useConnection(view, profile?.id)
  useFocusOnChange(view)

  const profileSelect = <ProfileSelect profiles={profiles} value={profile} onChange={setProfile} />
  return (
    <AppShell title={t.capture.title} records>
      <div className="capture">
        <div className="capture-top">
          <StepIndicator current={STEPS[view]} disabled={pick === 'waiting'} onPick={select} onPlace={() => capture.adjustRegion()} />
          {view !== 'pick' && <PickMessage state={pick} />}
        </div>
        <div className="capture-main">
          {view === 'browser' && <UnsupportedNotice reason="browser" />}
          {view === 'off' && <UnsupportedNotice reason="off" />}
          {view === 'black' && (
            <UnsupportedNotice reason="black">
              <button type="button" className="button" disabled={pick === 'waiting'} onClick={select}>
                {t.capture.pick.again}
              </button>
            </UnsupportedNotice>
          )}
          {view === 'pick' && (
            <>
              {lostReason && (
                <div className="alert alert-danger" role="alert">
                  <div>
                    <CaptureStatus state="lost" />
                    <p>{t.auto.lost[lostReason]}</p>
                  </div>
                </div>
              )}
              <ScreenPicker state={pick} onSelect={select} />
            </>
          )}
          {view === 'place' && <RegionEditor />}
          {view === 'check' && <BoardReview />}
          {view === 'active' && <ActivePanel />}
        </div>
        {view !== 'browser' && view !== 'active' && (
          <div className="capture-side">
            {view === 'place' && <PlacePanel />}
            {view === 'check' ? <StartPanel onStarted={finish} /> : profileSelect}
          </div>
        )}
      </div>
    </AppShell>
  )
}

/** 공유 중이면 그 화면의 프로필, 아니면 고른 것 → 연결했던 것 → 가장 최근에 맞춘 것 → 켜진 첫 프로필 */
function useProfile() {
  const { capture, profiles: store, calibrations } = useServices()
  const profiles = useReadable(store)
  const saved = useReadable(calibrations)
  const session = useCapture()
  const [chosenId, setChosenId] = useState<string>()
  const isChoosing = session.state === 'idle' || session.state === 'lost' || session.isBlack
  const wanted = [isChoosing ? chosenId : undefined, session.profileId, ...saved.map((area) => area.profileId)]
  const known = wanted.map((id) => profiles.find((profile) => profile.id === id)).find((profile) => profile)
  return {
    profiles,
    profile: known ?? profiles.find((profile) => profile.enabled) ?? profiles[0],
    setProfile: (id: string) => {
      setChosenId(id)
      if (session.state === 'calibrating') capture.setProfile(id)
    },
  }
}

function useConnection(view: View, profileId: string | undefined) {
  const { t } = useI18n()
  const { capture, profiles, recorder } = useServices()
  const toast = useToast()
  const [pick, setPick] = useState<{ view: View; state: PickState }>({ view, state: 'ready' })
  // 단계가 바뀌면 지난번에 고르지 못한 이유를 지운다.
  if (pick.view !== view) setPick({ view, state: pick.state === 'waiting' ? 'waiting' : 'ready' })
  const isHere = useRef(false)
  const isWaiting = useRef(false)

  useEffect(() => void profiles.refresh(), [profiles])

  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
      // StrictMode는 화면을 떼었다가 바로 다시 붙인다. 정말 벗어났는지 잠깐 뒤에 확인한다.
      setTimeout(() => {
        const { state } = capture.getSnapshot()
        if (!isHere.current && (isWaiting.current || state === 'calibrating' || state === 'syncing')) capture.stop()
      }, 0)
    }
  }, [capture])

  const select = async () => {
    if (!profileId) return
    isWaiting.current = true
    setPick({ view, state: 'waiting' })
    const result = await capture.selectScreen(profileId)
    isWaiting.current = false
    if (!isHere.current) return
    keepFocus()
    setPick((now) => ({ ...now, state: result === 'blocked' || result === 'failed' ? result : 'ready' }))
    const { state } = capture.getSnapshot()
    if (result !== 'cancelled' || (state !== 'idle' && state !== 'lost')) return
    navigate('/')
    toast.show({ message: t.capture.pick.cancelled })
  }

  const finish = (mode: StartMode, before: Round[]) => {
    if (!isHere.current) return
    navigate('/')
    // 새 슈로 시작한 것은 앱 공통 알림이 알린다.
    if (mode === 'continue') toast.show({ message: t.capture.start.started })
    if (mode !== 'replace') return
    const replaced = recorder.getSnapshot().shoe
    toast.show({
      message: t.capture.start.replaced,
      onUndo: () => {
        const { shoe } = recorder.getSnapshot()
        if (!shoe || shoe.id !== replaced?.id) return
        // 그사이에 새 판이 더해졌으면 마지막 변경만 취소해서는 바꾸기 전으로 돌아가지 않는다.
        recorder.dispatch(shoe.rounds === replaced.rounds ? { type: 'undo' } : { type: 'replaceAll', rounds: before })
      },
    })
  }

  return { pick: pick.state, select: () => void select(), finish }
}

function useFocusOnChange(view: View) {
  const previous = useRef(view)
  useEffect(() => {
    if (previous.current === view) return
    previous.current = view
    window.scrollTo(0, 0)
    keepFocus()
  }, [view])
}

/** 누른 버튼이 사라지거나 막혀 초점을 잃었으면 본문에 둔다. */
function keepFocus() {
  if (document.activeElement === document.body) document.getElementById('content')?.focus({ preventScroll: true })
}
