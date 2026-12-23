import type { ScreenProfile } from '../types.ts'
import { evolutionSpeedMobile } from './evolutionSpeedMobile.ts'

/** 앱에 포함해 배포하는 화면 프로필. 문제가 생기면 config/profiles.json으로 끈다. */
export const SCREEN_PROFILES: readonly ScreenProfile[] = [evolutionSpeedMobile]
