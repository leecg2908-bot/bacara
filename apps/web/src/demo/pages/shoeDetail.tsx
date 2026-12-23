import { useState } from 'react'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { ShoeDetailScreen } from '../../screens/shoes/ShoeDetailScreen.tsx'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

const ID = '00000000-0000-4000-8000-000000000001'
const sample = shoeOf('BbPPTTBBPBPPPPpBTTBBPBPPBBBPBPPPPPPPBBPBTPPB', { id: ID, status: 'closed', startedAt: new Date(2026, 11, 23, 14, 5).getTime() })

function DetailDemo({ state }: { state: 'loading' | 'normal' | 'missing' }) {
  const [services] = useState(() => {
    const fake = fakeServices({ shoes: state === 'normal' ? [sample] : [] }).services
    if (state === 'loading') fake.shoes.get = () => new Promise(() => {})
    return fake
  })
  return (
    <ServicesContext value={services}>
      <ToastProvider>
        <ShoeDetailScreen shoeId={ID} />
      </ToastProvider>
    </ServicesContext>
  )
}

export const demo: Demo = {
  path: 'shoe-detail',
  title: '슈 상세',
  states: {
    loading: () => <DetailDemo key="loading" state="loading" />,
    normal: () => <DetailDemo key="normal" state="normal" />,
    missing: () => <DetailDemo key="missing" state="missing" />,
  },
}
