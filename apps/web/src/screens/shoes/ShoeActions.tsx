import { useId, useState } from 'react'
import { shoesToCsv, shoesToJson } from '@scoreboard/core'
import type { Shoe } from '@scoreboard/core'
import { useRecorder, useServices } from '../../app/ServicesContext.ts'
import { fileName } from '../../downloadFile.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { navigate } from '../../router.tsx'
import { useSaveFile } from '../../useSaveFile.ts'

interface ShoeActionsProps {
  shoe: Shoe
  canEdit: boolean
  onDelete: (isKeyboard: boolean) => Promise<void>
}

export function ShoeActions({ shoe, canEdit, onDelete }: ShoeActionsProps) {
  const { t, shoeName } = useI18n()
  const words = t.shoes.detail
  const { recorder } = useServices()
  const loading = useRecorder().status === 'loading'
  const saveFile = useSaveFile()
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const resume = () =>
    run(async () => {
      // 기록 중인 다른 슈는 openShoe가 닫아 저장한다.
      if (await recorder.openShoe(shoe.id)) navigate('/')
      else setFailed(true)
    })

  return (
    <section className="shoe-actions panel" aria-labelledby={titleId}>
      <h2 id={titleId}>{words.actions}</h2>
      <button type="button" className="button button-primary" disabled={!canEdit || busy || loading} onClick={() => void resume()}>
        {words.resume}
      </button>
      <button type="button" className="button" onClick={() => saveFile(fileName(shoeName(shoe), 'csv'), shoesToCsv([shoe]), 'text/csv')}>
        {words.exportCsv}
      </button>
      <button type="button" className="button" onClick={() => saveFile(fileName(shoeName(shoe), 'json'), shoesToJson([shoe]), 'application/json')}>
        {words.exportJson}
      </button>
      <button type="button" className="button button-danger" disabled={!canEdit || busy} onClick={({ detail }) => void run(() => onDelete(detail === 0))}>
        {words.delete}
      </button>
      {failed && (
        <p className="shoe-error" role="alert">
          {t.shoes.actionError}
        </p>
      )}
    </section>
  )
}
