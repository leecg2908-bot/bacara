const TONE_S = 0.14
const GAP_S = 0.06
const PITCH_HZ = 660
const VOLUME = 0.12
/** 두 음이 끝나고도 남는 시간 */
const CLOSE_AFTER_MS = 1000

/** 확인이 필요할 때 짧은 음을 두 번 낸다. 소리를 낼 수 없으면 조용히 넘어간다. */
export function playHoldSound(): void {
  try {
    const context = new AudioContext()
    const now = context.currentTime
    for (const from of [now, now + TONE_S + GAP_S]) {
      const tone = context.createOscillator()
      const volume = context.createGain()
      tone.frequency.value = PITCH_HZ
      // 갑자기 켜고 끄면 음 앞뒤에 잡음이 난다.
      volume.gain.setValueAtTime(0, from)
      volume.gain.linearRampToValueAtTime(VOLUME, from + 0.01)
      volume.gain.linearRampToValueAtTime(0, from + TONE_S)
      tone.connect(volume).connect(context.destination)
      tone.start(from)
      tone.stop(from + TONE_S)
    }
    // 브라우저가 소리를 막으면 음이 끝났다는 알림도 오지 않아서 시간으로 닫는다.
    setTimeout(() => void context.close(), CLOSE_AFTER_MS)
  } catch {
    // 소리는 보조 알림이다. 같은 내용이 화면에 보인다.
  }
}
