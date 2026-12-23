import { Component } from 'react'
import type { ReactNode } from 'react'

/** 화면 하나의 오류가 앱 전체를 멈추지 않게 한다. 경로를 key로 주어 다른 화면으로 옮기면 처음부터 다시 그린다. */
export class ErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
