import { useRef } from 'react'
import { useServices } from './app/ServicesContext.ts'
import { downloadFile } from './downloadFile.ts'
import { useI18n } from './i18n/useI18n.ts'
import { useToast } from './layout/Toast.tsx'

/** 사용자의 기기에 파일로 저장한다. 안드로이드 앱의 화면에서는 내려받기가 되지 않아 앱이 저장한다. */
export function useSaveFile(): typeof downloadFile {
  const { t } = useI18n()
  const { android } = useServices()
  const toast = useToast()
  const isSaving = useRef(false)
  if (!android) return downloadFile
  return (...file) => {
    // 저장 창이 뜨기 전에 또 누르면 창이 둘 열리고, 앱은 두 파일에 모두 나중 내용을 넣는다.
    if (isSaving.current) return
    isSaving.current = true
    void android.saveFile(...file).then((result) => {
      isSaving.current = false
      if (result !== 'cancelled') toast.show({ message: t.android.file[result] })
    })
  }
}
