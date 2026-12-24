import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Settings } from '@scoreboard/core'
import { SCREEN_PROFILES, connectScreen, planTies } from '@scoreboard/vision'
import type { BoardSnapshot } from '@scoreboard/vision'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { ToastProvider } from '../../layout/Toast.tsx'
import { BoardReview } from '../../screens/capture/BoardReview.tsx'
import { StartPanel } from '../../screens/capture/StartPanel.tsx'
import { RegionEditor } from '../../screens/capture/RegionEditor.tsx'
import type { FakeSession } from '../../testing/fakeCapture.ts'
import { fakeServices } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'
import { sampleScreen, type SampleScreen } from '../sampleScreen.ts'

const SHORT = 'BbPPTBBPpBPPPPpBTTBBPBPPBBB'
const TIES = 'BTTPPTBBPBTTPPPBTBPPTTBPBBTPPBPBTPP'
const LONG = 'BbPPTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPBbpPBBBBPPBPBPTBPPBBPBB'

/** 읽은 칸 몇 개를 흐리게 읽힌 것으로 바꾼다. */
const blur = (board: BoardSnapshot, places: readonly string[]): BoardSnapshot => ({
  ...board,
  minConfidence: 0.3,
  cells: board.cells.map((cell) => (places.includes(`${cell.col}:${cell.row}`) ? { ...cell, confidence: 0.3 } : cell)),
})

interface PartsProps {
  code?: string
  settings?: Partial<Settings>
  /** 진짜로 읽은 상태에서 바꿀 값 */
  change?: (sample: SampleScreen) => Partial<FakeSession>
  children: ReactNode
}

function Parts({ code = SHORT, settings = {}, change = () => ({}), children }: PartsProps) {
  const [services] = useState(() => {
    const sample = sampleScreen(code)
    const [profile] = SCREEN_PROFILES
    if (!profile) throw new Error('화면 프로필이 없습니다.')
    const { services, screen } = fakeServices({
      settings,
      capture: { state: 'calibrating', profileId: profile.id, ...sample, ...connectScreen(sample.board, [], profile), ...change(sample) },
    })
    services.capture.locate = async () => {
      await new Promise((resolve) => setTimeout(resolve, 600))
      screen.session.set({ ...screen.session.getSnapshot(), region: sample.region })
      return true
    }
    return services
  })
  return (
    <ServicesContext value={services}>
      <ToastProvider>
        <AppShell title="화면 연결">
          {/* 화면 연결의 본문 칸과 너비가 같다. 넓은 화면에서는 오른쪽에 360px 칸이 하나 더 있다. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 32, width: 'max(min(100%, 872px), 100% - 376px)' }}>{children}</div>
        </AppShell>
      </ToastProvider>
    </ServicesContext>
  )
}

const both = (
  <>
    <RegionEditor />
    <BoardReview />
  </>
)
const hardToRead = ({ board }: SampleScreen) => ({ board: blur(board, ['1:1', '5:0', '6:2']) })

export const demo: Demo = {
  path: 'capture-parts',
  title: '화면 연결의 영역 맞추기와 결과 확인',
  states: {
    placing: () => <Parts key="placing" change={() => ({ board: undefined, candidates: [] })}><RegionEditor /></Parts>,
    placingZoomed: () => <Parts key="placingZoomed"><RegionEditor /></Parts>,
    misaligned: () => (
      <Parts key="misaligned" change={({ region }) => ({ region: { ...region, x: region.x + 0.006, y: region.y + 0.008, width: region.width * 1.02 }, candidates: [], problem: 'unreadable' })}>
        <RegionEditor />
      </Parts>
    ),
    tooSmall: () => (
      <Parts key="tooSmall" change={({ region }) => ({ region: { ...region, width: region.width * 0.4, height: region.height * 0.4 }, candidates: [], problem: 'too-small' })}>
        {both}
      </Parts>
    ),
    searching: () => <Parts key="searching" change={() => ({ region: undefined, board: undefined, candidates: [] })}><RegionEditor /></Parts>,
    review: () => <Parts key="review"><BoardReview /></Parts>,
    reviewUnsure: () => <Parts key="reviewUnsure" change={hardToRead}><BoardReview /></Parts>,
    tooManyTies: () => (
      <Parts key="tooManyTies" code={TIES} change={({ board }) => ({ state: 'syncing', tiePlan: planTies(board, SCREEN_PROFILES[0]!) ?? undefined })}>
        <StartPanel onStarted={() => {}} />
      </Parts>
    ),
    reviewLong: () => <Parts key="reviewLong" code={LONG}><BoardReview /></Parts>,
    english: () => <Parts key="english" settings={{ locale: 'en' }} change={hardToRead}>{both}</Parts>,
    chinese: () => <Parts key="chinese" settings={{ locale: 'zh-Hans', markStyle: 'hanzi' }} change={hardToRead}>{both}</Parts>,
  },
}
