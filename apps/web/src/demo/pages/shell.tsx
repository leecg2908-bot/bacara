import type { ReactNode } from 'react'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { AppShell } from '../../layout/AppShell.tsx'
import { ToastProvider, useToast } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

function wrap(children: ReactNode, options: Parameters<typeof fakeServices>[0] = {}) {
  return <ServicesContext value={fakeServices(options).services}><ToastProvider>{children}</ToastProvider></ServicesContext>
}

function ToastButton() {
  const toast = useToast()
  return <button type="button" className="button" onClick={() => toast.show({ message: '슈를 삭제했어요', onUndo: () => {} })}>알림 보기</button>
}

export const demo: Demo = {
  path: 'p2-s0-t1',
  title: '공통 틀',
  states: {
    normal: () => wrap(<AppShell title="설정"><section className="panel"><h2>패널 제목</h2><p className="muted">보조 문구입니다.</p><ToastButton /></section></AppShell>),
    board: () => wrap(<AppShell title="기록판" variant="board" status={<span>12월 23일 14:00 슈 · 42판 · 저장됨</span>}><section className="panel">본문</section></AppShell>),
    empty: () => wrap(<AppShell title="슈 기록"><p className="muted">저장된 슈가 없어요</p></AppShell>),
    loading: () => wrap(<AppShell title="불러오는 중"><p className="muted">불러오는 중</p></AppShell>),
    error: () => wrap(<AppShell title="기록판" records>본문</AppShell>, { shoes: [shoeOf('BP')], device: { saveState: 'failed', isWriter: false } }),
  },
}
