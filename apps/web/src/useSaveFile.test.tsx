// @vitest-environment jsdom
// 파일로 내보내는 세 화면이 모두 안드로이드에서는 앱의 저장 창을, 브라우저에서는 내려받기를 쓰는지 본다.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServicesContext } from './app/ServicesContext.ts'
import { downloadFile } from './downloadFile.ts'
import { SaveErrorAlert } from './layout/Alerts.tsx'
import { ToastProvider } from './layout/Toast.tsx'
import { SettingsScreen } from './screens/settings/SettingsScreen.tsx'
import { ShoeDetailScreen } from './screens/shoes/ShoeDetailScreen.tsx'
import { fakeServices, shoeOf } from './testing/fakeServices.ts'

vi.mock('./downloadFile.ts', async (original) => ({ ...(await original<object>()), downloadFile: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const shoe = shoeOf('BPT', { title: '내 슈' })
const PLACES = [
  { place: '저장 실패 알림', show: () => <SaveErrorAlert />, device: { saveState: 'failed' as const }, button: 'JSON 내보내기', file: '내 슈.json', type: 'application/json' },
  { place: '슈 상세의 CSV', show: () => <ShoeDetailScreen shoeId={shoe.id} />, button: 'CSV 내보내기', file: '내 슈.csv', type: 'text/csv' },
  { place: '슈 상세의 JSON', show: () => <ShoeDetailScreen shoeId={shoe.id} />, button: 'JSON 내보내기', file: '내 슈.json', type: 'application/json' },
  { place: '설정', show: () => <SettingsScreen />, button: '전체 내보내기', file: expect.stringMatching(/^baccarat-scoreboard-.*\.json$/) as string, type: 'application/json' },
]

/** 파일로 내보내는 버튼을 누른다. result는 안드로이드가 알려 준 결과 */
async function exportFrom({ show, device, button }: (typeof PLACES)[number], result?: 'saved' | 'cancelled' | 'failed') {
  const { services } = fakeServices({ shoes: [shoe], device, android: result && {} })
  const saveFile = vi.fn(async () => result ?? 'failed')
  if (services.android) services.android.saveFile = saveFile
  render(
    <ServicesContext value={services}>
      <ToastProvider>{show()}</ToastProvider>
    </ServicesContext>,
  )
  const exporter = await screen.findByRole<HTMLButtonElement>('button', { name: button })
  await waitFor(() => expect(exporter.disabled).toBe(false))
  await userEvent.click(exporter)
  await act(async () => {})
  return { saveFile, told: document.querySelector('.toast')?.textContent }
}

it('저장할 곳을 고르는 창이 뜨기 전에 다시 눌러도 하나만 열고, 끝나면 다시 저장할 수 있다', async () => {
  const { services } = fakeServices({ shoes: [shoe], android: {} })
  let finish: (result: 'cancelled') => void = () => {}
  const saveFile = vi.fn(() => new Promise<'cancelled'>((resolve) => (finish = resolve)))
  services.android!.saveFile = saveFile
  render(
    <ServicesContext value={services}>
      <ToastProvider>
        <ShoeDetailScreen shoeId={shoe.id} />
      </ToastProvider>
    </ServicesContext>,
  )
  const csv = await screen.findByRole('button', { name: 'CSV 내보내기' })
  await userEvent.dblClick(csv)
  // 창이 둘이면 먼저 연 파일에 나중 파일의 내용이 들어간다.
  await userEvent.click(screen.getByRole('button', { name: 'JSON 내보내기' }))
  expect(saveFile).toHaveBeenCalledOnce()
  await act(async () => finish('cancelled'))
  await userEvent.click(csv)
  expect(saveFile).toHaveBeenCalledTimes(2)
})

describe.each(PLACES)('$place', (where) => {
  const wanted = [where.file, expect.stringContaining('내 슈'), where.type]

  it('안드로이드에서는 사용자가 고른 곳에 저장하고 알린다', async () => {
    const { saveFile, told } = await exportFrom(where, 'saved')
    expect(saveFile).toHaveBeenCalledExactlyOnceWith(...wanted)
    expect(downloadFile).not.toHaveBeenCalled()
    expect(told).toBe('파일로 저장했어요')
  })

  it('안드로이드에서 저장하지 못하면 저장했다고 하지 않고, 그만두면 아무 말도 하지 않는다', async () => {
    expect((await exportFrom(where, 'failed')).told).toBe('파일로 저장하지 못했어요. 다시 시도해 주세요.')
    cleanup()
    expect((await exportFrom(where, 'cancelled')).told).toBeUndefined()
  })

  it('브라우저에서는 내려받는다', async () => {
    const { told } = await exportFrom(where)
    expect(downloadFile).toHaveBeenCalledExactlyOnceWith(...wanted)
    expect(told).toBeUndefined()
  })
})
