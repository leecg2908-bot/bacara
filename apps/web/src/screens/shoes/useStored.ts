import { useCallback, useEffect, useState } from 'react'
import { useServices } from '../../app/ServicesContext.ts'
import type { ShoeStore } from '../../state/types.ts'

/** 슈 저장소에서 읽고, 저장된 슈가 바뀌면 다시 읽는다. read는 값이 고정된 함수여야 한다. */
export function useStored<T>(read: (shoes: ShoeStore) => Promise<T>) {
  const { shoes } = useServices()
  const [result, setResult] = useState<{ data: T } | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // 늦게 끝난 지난 읽기가 새 값을 덮지 않게 마지막 읽기만 반영한다.
    let latest = 0
    const load = () => {
      const current = ++latest
      read(shoes).then(
        (data) => {
          if (current !== latest) return
          setResult({ data })
          setFailed(false)
        },
        () => current === latest && setFailed(true),
      )
    }
    const unsubscribe = shoes.subscribe(load)
    load()
    return () => {
      latest = -1
      unsubscribe()
    }
  }, [shoes, read, attempt])

  const retry = useCallback(() => {
    setFailed(false)
    setAttempt((value) => value + 1)
  }, [])
  return { result, failed, retry }
}
