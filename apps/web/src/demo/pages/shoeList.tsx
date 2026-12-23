import { useState } from 'react'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ShoeListScreen } from '../../screens/shoes/ShoeListScreen.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const EIGHTY = 'BbPPTTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPBbpPBBBBPPBPBPTBPPBBPBBBPPPBPBPPBTBBBPBPPB'
const DAY = 86_400_000
const START = new Date(2026, 11, 23, 14, 5).getTime()

const sample = Array.from({ length: 30 }, (_, index) =>
  shoeOf(EIGHTY.slice(index % 7, 20 + ((index * 17) % 60)), {
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    title: index === 1 ? '아주 긴 이름을 붙인 저녁 시간의 3번 테이블 기록 슈' : '',
    status: index === 0 ? 'active' : 'closed',
    startedAt: START - index * (DAY / 2),
    ...(index === 2 && { conflictOf: '00000000-0000-4000-8000-000000000001' }),
  }),
)

function ListDemo({ state }: { state: 'loading' | 'empty' | 'normal' | 'error' }) {
  const [services] = useState(() => {
    const fake = fakeServices({ shoes: state === 'normal' ? sample : [] }).services
    if (state === 'loading') fake.shoes.list = () => new Promise(() => {})
    if (state === 'error') fake.shoes.list = () => Promise.reject(new Error('demo'))
    return fake
  })
  return (
    <ServicesContext value={services}>
      <ShoeListScreen />
    </ServicesContext>
  )
}

export const demo: Demo = {
  path: 'shoe-list',
  title: '슈 기록',
  states: {
    loading: () => <ListDemo key="loading" state="loading" />,
    empty: () => <ListDemo key="empty" state="empty" />,
    normal: () => <ListDemo key="normal" state="normal" />,
    error: () => <ListDemo key="error" state="error" />,
  },
}
