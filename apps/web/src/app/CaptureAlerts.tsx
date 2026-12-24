import { useEffect, useEffectEvent } from 'react'
import { playHoldSound } from '../capture/holdSound.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { useToast } from '../layout/Toast.tsx'
import { useServices } from './ServicesContext.ts'

/** 어느 화면을 보고 있어도 자동 인식이 한 일을 알린다. */
export function CaptureAlerts() {
  const { t } = useI18n()
  const { capture, settings } = useServices()
  const toast = useToast()

  const tellNewShoe = useEffectEvent((undo: () => Promise<void>, mayMissRounds: boolean) => {
    const { started, startedMissing } = t.board.newShoe
    toast.show({ message: mayMissRounds ? startedMissing : started, onUndo: () => void undo(), auto: true, kind: 'new-shoe' })
  })
  useEffect(() => capture.onNewShoe((undo, mayMissRounds) => tellNewShoe(undo, mayMissRounds)), [capture])

  useEffect(() => {
    let previous = capture.getSnapshot().state
    return capture.subscribe(() => {
      const { state } = capture.getSnapshot()
      if (state === 'hold' && previous !== 'hold' && settings.getSnapshot().holdSound) playHoldSound()
      previous = state
    })
  }, [capture, settings])

  return null
}
