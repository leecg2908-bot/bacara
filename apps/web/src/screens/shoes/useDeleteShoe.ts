import { useCallback } from 'react'
import type { Shoe } from '@scoreboard/core'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'

/**
 * 바로 숨기고 되돌리기 알림을 띄운다. 알림이 끝난 뒤에만 완전히 지운다.
 * 기록 중인 슈를 숨기면 기록기는 저장소 알림을 받아 그 슈를 내려놓고, 되돌리면 다시 잡는다.
 * 숨기지 못하면 거절한다.
 */
export function useDeleteShoe() {
  const { shoes } = useServices()
  const toast = useToast()
  const { t, format, shoeName } = useI18n()

  return useCallback(
    async (shoe: Shoe, { onHidden, onRestored }: { onHidden?: () => void; onRestored: () => void }) => {
      await shoes.hide(shoe.id)
      onHidden?.()
      toast.show({
        message: format(t.shoes.deleted, { name: shoeName(shoe) }),
        onUndo: () => void shoes.restore(shoe.id).then(onRestored, () => toast.show({ message: t.shoes.actionError })),
        // 지우지 못해도 다음에 앱을 켤 때 purgeExpired가 정리한다.
        onExpire: () => void shoes.purge(shoe.id).catch(() => {}),
      })
    },
    [shoes, toast, t, format, shoeName],
  )
}
