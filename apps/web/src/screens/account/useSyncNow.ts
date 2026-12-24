import { useState } from 'react'
import { useServices, useSync } from '../../app/ServicesContext.ts'
import { returnFocus } from '../../layout/keepFocus.ts'

/** 버튼을 눌러 바로 맞추기. isAsked는 누른 때부터 다음에 스스로 맞출 때까지다. */
export function useSyncNow() {
  const { sync } = useServices()
  const { state } = useSync()
  const [step, setStep] = useState<'none' | 'running' | 'done'>('none')
  if (step === 'done' && state === 'syncing') setStep('none')

  const syncNow = async () => {
    const pressed = document.activeElement
    setStep('running')
    await sync.syncNow()
    setStep('done')
    returnFocus(pressed)
  }
  return { isAsked: step !== 'none', isRunning: step === 'running', syncNow }
}
