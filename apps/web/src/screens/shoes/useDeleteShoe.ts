import { useCallback } from 'react'
import type { Shoe } from '@scoreboard/core'
import { useServices } from '../../app/ServicesContext.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { useToast } from '../../layout/Toast.tsx'

interface DeleteOptions {
  onHidden?: () => void
  onRestored: () => void
  /** 키보드로 지웠을 때 준다. 초점을 되돌리기에 두고, 되돌리지 않고 떠나면 부른다. */
  onLeave?: (() => void) | undefined
}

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
    async (shoe: Shoe, { onHidden, onRestored, onLeave }: DeleteOptions) => {
      await shoes.hide(shoe.id)
      onHidden?.()
      toast.show({
        message: format(t.shoes.deleted, { name: shoeName(shoe) }),
        onUndo: () => void shoes.restore(shoe).then(onRestored, () => toast.show({ message: t.shoes.actionError })),
        onLeave,
        // 지우지 못해도 다음에 앱을 켤 때 purgeExpired가 정리한다.
        onExpire: () => void shoes.purge(shoe.id).catch(() => {}),
      })
    },
    [shoes, toast, t, format, shoeName],
  )
}
