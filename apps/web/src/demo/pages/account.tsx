import { useState } from 'react'
import type { ComponentProps } from 'react'
import { ServicesContext } from '../../app/ServicesContext.ts'
import { ToastProvider } from '../../layout/Toast.tsx'
import { AccountScreen } from '../../screens/account/AccountScreen.tsx'
import { ApiError } from '../../sync/apiClient.ts'
import { fakeServices, shoeOf } from '../../testing/fakeServices.ts'
import type { Demo } from '../DemoScreen.tsx'

type Options = Parameters<typeof fakeServices>[0]
const signedIn = { status: 'signed-in', email: 'me@example.com' } as const
const last = new Date(2026, 11, 23, 14, 5).getTime()

/** 이메일에 아무 주소나 적으면 코드 단계로 간다. codeError면 어떤 코드든 틀린다. */
function AccountDemo({ options = {}, codeError = false }: { options?: Options; codeError?: boolean }) {
  const [services] = useState<ComponentProps<typeof ServicesContext>['value']>(() => {
    const fake = fakeServices({ shoes: [shoeOf('BPPBT')], ...options }).services
    let left = 5
    if (codeError) fake.account.verify = () => Promise.reject(new ApiError(400, 'INVALID_CODE', { attemptsRemaining: Math.max(0, --left) }))
    return fake
  })
  return (
    <ServicesContext value={services}>
      <ToastProvider>
        <AccountScreen />
      </ToastProvider>
    </ServicesContext>
  )
}

export const demo: Demo = {
  path: 'account',
  title: '계정',
  states: {
    email: () => <AccountDemo key="email" />,
    codeError: () => <AccountDemo key="codeError" codeError />,
    signedIn: () => <AccountDemo key="signedIn" options={{ account: signedIn, sync: { state: 'idle', pendingCount: 0, lastSyncedAt: last } }} />,
    syncFailed: () => <AccountDemo key="syncFailed" options={{ account: signedIn, sync: { state: 'failed', pendingCount: 2, lastSyncedAt: last } }} />,
    expired: () => <AccountDemo key="expired" options={{ account: { status: 'expired', email: 'me@example.com' } }} />,
    english: () => <AccountDemo key="english" options={{ settings: { locale: 'en' } }} />,
    chinese: () => <AccountDemo key="chinese" options={{ account: signedIn, sync: { state: 'idle', pendingCount: 1, lastSyncedAt: last }, settings: { locale: 'zh-Hans' } }} />,
  },
}
