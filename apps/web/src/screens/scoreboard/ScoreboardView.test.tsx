// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import { ScoreboardScreen } from './ScoreboardScreen.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(cleanup)

function open(options: Parameters<typeof fakeServices>[0] = {}) {
  const fake = fakeServices(options)
  render(
    <ServicesContext value={fake.services}>
      <ToastProvider>
        <ScoreboardScreen />
      </ToastProvider>
    </ServicesContext>,
  )
  return { ...fake, user: userEvent.setup() }
}
// 샘플 영상 12판째 화면과 같은 순서
const SAMPLE = 'BPPPBPPPPPBP'

describe('기록판 표시', () => {
  it('상태 줄에 슈 이름, 판 수, 저장 상태가 있다', () => {
    open({ shoes: [shoeOf(SAMPLE, { title: '3번 테이블' })] })
    const status = within(document.querySelector<HTMLElement>('.shell-header')!)
    expect(status.getByText('3번 테이블')).toBeTruthy()
    expect(status.getByText('12판')).toBeTruthy()
    expect(status.getByText('저장됨')).toBeTruthy()
  })

  it('첫 판 전에는 안내 문구를 보여 주고 問路는 아직 표시할 수 없다고 한다', () => {
    open()
    expect(screen.getByText('첫 결과를 입력하면 로드가 그려져요')).toBeTruthy()
    expect(screen.getByText('아직 표시할 수 없어요')).toBeTruthy()
  })

  it('로드 5개와 問路 두 줄을 모두 그린다', () => {
    open({ shoes: [shoeOf(SAMPLE)] })
    for (const name of ['구슬판', '대로', '대안로', '소로', '갑충로']) expect(screen.getByRole('heading', { name })).toBeTruthy()
    expect(screen.getByRole('button', { name: '다음이 뱅커면 대안로 빨강, 소로 파랑, 갑충로 빨강' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '다음이 플레이어면 대안로 파랑, 소로 빨강, 갑충로 파랑' })).toBeTruthy()
    expect(screen.queryByText('첫 결과를 입력하면 로드가 그려져요')).toBeNull()
  })

  it('問路 줄을 누르면 세 로드에 예상 칸을 그린다', async () => {
    const { user } = open({ shoes: [shoeOf(SAMPLE)] })
    const count = () => document.querySelectorAll('[data-preview]').length
    expect(count()).toBe(0)
    await user.click(screen.getByRole('button', { name: /^다음이 플레이어면/ }))
    expect([...document.querySelectorAll('[data-preview]')].map((mark) => mark.getAttribute('data-preview'))).toEqual(['blue', 'red', 'blue'])
  })

  it('집계는 횟수만 보여 주고 퍼센트는 없다', () => {
    open({ shoes: [shoeOf('BbPTPpBbp')] })
    const stats = within(screen.getByRole('region', { name: '집계' }))
    const value = (name: string) => stats.getByText(name).nextElementSibling?.textContent
    expect([value('뱅커'), value('플레이어'), value('타이'), value('뱅커 페어'), value('플레이어 페어')]).toEqual(['2', '2', '1', '2', '2'])
    expect(document.body.textContent).not.toContain('%')
  })

  it('저장에 실패하면 저장됨을 보여 주지 않고 다시 시도와 내보내기를 보여 준다', () => {
    open({ shoes: [shoeOf('BP')], device: { saveState: 'failed' } })
    expect(screen.queryByText('저장됨')).toBeNull()
    const alert = within(screen.getByRole('alert'))
    expect(alert.getByRole('button', { name: '다시 시도' })).toBeTruthy()
    expect(alert.getByRole('button', { name: 'JSON 내보내기' })).toBeTruthy()
  })

  it('읽기 전용이면 입력을 막고, 여기서 기록하기를 누르면 풀린다', async () => {
    const { user } = open({ shoes: [shoeOf('BP')], device: { isWriter: false } })
    const banker = screen.getByRole<HTMLButtonElement>('button', { name: '뱅커' })
    expect(banker.disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '새 슈' }).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: '여기서 기록하기' }))
    expect(banker.disabled).toBe(false)
  })

  it('판 고치기에서 다른 판으로 옮기면 몇 판이고 결과가 무엇인지 읽어 주고, 처음 열 때는 제목만 읽힌다', async () => {
    const { user } = open({ shoes: [shoeOf('BPT')] })
    await user.click(screen.getByRole('button', { name: '1판 뱅커 고치기' }))
    const dialog = screen.getByRole('dialog', { name: '1판 고치기' })
    const spoken = () => dialog.querySelector('[aria-live="polite"]')!.textContent
    expect(spoken()).toBe('')
    const [previous, next] = [within(dialog).getByRole('button', { name: '이전 판' }), within(dialog).getByRole('button', { name: '다음 판' })]
    await user.click(next)
    expect(spoken()).toBe('2판 플레이어')
    expect(document.activeElement).toBe(next)
    await user.click(previous)
    expect(spoken()).toBe('1판 뱅커')
  })

  it('색의 뜻 도움말을 열고 닫는다', async () => {
    const { user } = open({ shoes: [shoeOf('BP')] })
    await user.click(screen.getByRole('button', { name: '중국점 색의 뜻 보기' }))
    const dialog = within(screen.getByRole('dialog', { name: '중국점 색의 뜻' }))
    expect(dialog.getByText(/뱅커와 플레이어가 아니에요/)).toBeTruthy()
    await user.click(dialog.getByRole('button', { name: '닫기' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
