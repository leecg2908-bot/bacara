import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { Region } from '@scoreboard/vision'
import { useCapture } from '../../app/ServicesContext.ts'
import { edgesIn, WHOLE } from './regionGeometry.ts'
import './regionEditor.css'

interface ScreenViewProps {
  /** 공유한 화면에서 보여 줄 부분. 화면 끝을 넘는 곳은 비워 둔다. */
  view: Region
  label: string
  children?: ReactNode
}

/** 첫 장면을 받기 전에는 화면의 크기를 모른다. */
const UNKNOWN = { width: 16, height: 9 }

/** 공유한 화면의 일부를 상자에 차게 보여 주고 같은 상자 위에 children을 겹친다. */
export function ScreenView({ view, label, children }: ScreenViewProps) {
  const { preview, sourceSize = UNKNOWN } = useCapture()
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const element = video.current
    if (!element || !preview) return
    element.srcObject = preview
    return () => {
      element.srcObject = null
    }
  }, [preview])

  const { left, top } = edgesIn(view, WHOLE)
  return (
    <div className="screen-view" style={{ '--ratio': (view.width * sourceSize.width) / (view.height * sourceSize.height) }}>
      <video
        ref={video}
        aria-label={label}
        muted
        autoPlay
        playsInline
        style={{ width: `${100 / view.width}%`, height: `${100 / view.height}%`, left: `${left}%`, top: `${top}%` }}
      />
      {children}
    </div>
  )
}
