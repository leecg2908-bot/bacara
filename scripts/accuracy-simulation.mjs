// 세 가지 B/P/T 확률 추정 방식의 정확도 비교 (Brier score, 낮을수록 정확)
// 1) transition: 현재 구현 (predictProbabilities, prior 48 + 전이 빈도)
// 2) flat: 8덱 이론값 고정
// 3) exact: 남은 카드 구성의 정확 조합 열거 (설계안)

const THEO = { banker: 0.458597, player: 0.446247, tie: 0.095156 }
const OUT = ['banker', 'player', 'tie']

// ---------- 정확 열거 엔진 (설계안 exactOdds) ----------
function bankerDrawsOn(bt, d) {
  if (bt <= 2) return true
  if (bt === 3) return d !== 8
  if (bt === 4) return d >= 2 && d <= 7
  if (bt === 5) return d >= 4 && d <= 7
  if (bt === 6) return d === 6 || d === 7
  return false
}

function exactOdds(counts) {
  const N = counts.reduce((a, b) => a + b, 0)
  let pB = 0, pP = 0, pT = 0
  function settle(w, pt, bt) {
    if (pt > bt) pP += w
    else if (bt > pt) pB += w
    else pT += w
  }
  function afterPlayerDraw(w, pt, bt, d, remaining) {
    if (bankerDrawsOn(bt, d)) {
      for (let e = 0; e < 10; e++) {
        if (!counts[e]) continue
        const w6 = counts[e] / remaining
        counts[e]--
        settle(w * w6, pt, (bt + e) % 10)
        counts[e]++
      }
    } else settle(w, pt, bt)
  }
  for (let p1 = 0; p1 < 10; p1++) {
    if (!counts[p1]) continue
    const w1 = counts[p1] / N
    counts[p1]--
    for (let b1 = 0; b1 < 10; b1++) {
      if (!counts[b1]) continue
      const w2 = counts[b1] / (N - 1)
      counts[b1]--
      for (let p2 = 0; p2 < 10; p2++) {
        if (!counts[p2]) continue
        const w3 = counts[p2] / (N - 2)
        counts[p2]--
        for (let b2 = 0; b2 < 10; b2++) {
          if (!counts[b2]) continue
          const w4 = counts[b2] / (N - 3)
          counts[b2]--
          const w0 = w1 * w2 * w3 * w4
          const pt = (p1 + p2) % 10, bt = (b1 + b2) % 10
          if (pt >= 8 || bt >= 8) { settle(w0, pt, bt); counts[b2]++; continue }
          if (pt <= 5) {
            for (let d = 0; d < 10; d++) {
              if (!counts[d]) continue
              const w5 = counts[d] / (N - 4)
              counts[d]--
              afterPlayerDraw(w0 * w5, (pt + d) % 10, bt, d, N - 5)
              counts[d]++
            }
          } else if (bt <= 5) {
            for (let e = 0; e < 10; e++) {
              if (!counts[e]) continue
              const w5 = counts[e] / (N - 4)
              counts[e]--
              settle(w0 * w5, pt, (bt + e) % 10)
              counts[e]++
            }
          } else settle(w0, pt, bt)
          counts[b2]++
        }
        counts[p2]++
      }
      counts[b1]++
    }
    counts[p1]++
  }
  return { banker: pB, player: pP, tie: pT }
}

// ---------- 오라클 검증: 풀 8덱 ----------
const full = [128, 32, 32, 32, 32, 32, 32, 32, 32, 32]
const oracle = exactOdds([...full])
console.log('오라클 검증 (풀 8덱 정확 열거):')
console.log(`  B ${(oracle.banker * 100).toFixed(4)}% (이론 45.8597)`)
console.log(`  P ${(oracle.player * 100).toFixed(4)}% (이론 44.6247)`)
console.log(`  T ${(oracle.tie * 100).toFixed(4)}% (이론 9.5156)`)
const oracleOk =
  Math.abs(oracle.banker - 0.458597) < 1e-5 &&
  Math.abs(oracle.player - 0.446247) < 1e-5 &&
  Math.abs(oracle.tie - 0.095156) < 1e-5
console.log(`  → ${oracleOk ? 'PASS' : 'FAIL'}\n`)
if (!oracleOk) process.exit(1)

// ---------- 현재 구현 (predict.ts predictProbabilities) 충실 이식 ----------
function transitionPredict(winners) {
  const totals = { banker: 0, player: 0, tie: 0 }
  winners.forEach((w) => totals[w]++)
  const trans = {}
  OUT.forEach((a) => { trans[a] = {}; OUT.forEach((b) => { trans[a][b] = 0 }) })
  for (let i = 1; i < winners.length; i++) trans[winners[i - 1]][winners[i]]++
  const last = winners[winners.length - 1]
  const fromCounts = last === undefined ? undefined : trans[last]
  const fromTotal = fromCounts ? OUT.reduce((s, w) => s + fromCounts[w], 0) : 0
  const counts = fromTotal > 0 ? fromCounts : totals
  const countTotal = fromTotal > 0 ? fromTotal : winners.length
  const p = {}
  OUT.forEach((w) => { p[w] = (THEO[w] * 48 + (counts[w] ?? 0) + 1) / (48 + countTotal + 3) })
  return p
}

// ---------- 실제 카드로 슈 시뮬레이션 ----------
function makeDeck() {
  const d = []
  for (let i = 0; i < 128; i++) d.push(0)
  for (let v = 1; v <= 9; v++) for (let i = 0; i < 32; i++) d.push(v)
  return d
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
function dealHand(deck, dealt) {
  const take = () => {
    const v = deck.pop()
    dealt.push(v)
    return v
  }
  const p1 = take(), b1 = take(), p2 = take(), b2 = take()
  let pt = (p1 + p2) % 10, bt = (b1 + b2) % 10
  if (pt < 8 && bt < 8) {
    if (pt <= 5) {
      const d = take()
      pt = (pt + d) % 10
      if (bankerDrawsOn(bt, d)) bt = (bt + take()) % 10
    } else if (bt <= 5) bt = (bt + take()) % 10
  }
  return pt > bt ? 'player' : bt > pt ? 'banker' : 'tie'
}

const brier = (f, o) => OUT.reduce((s, w) => s + (f[w] - (w === o ? 1 : 0)) ** 2, 0)
const dist2 = (f, g) => OUT.reduce((s, w) => s + (f[w] - g[w]) ** 2, 0)

const SHOES = 150
const EXACT_FROM = 8 // 앞 8판은 구성 변화가 미미해 생략
const diffsTrans = [], diffsExact = [], gains = [], wiggles = [], flips = []
let bFlatSum = 0, bTransSum = 0, bExactSum = 0, nAll = 0, nExact = 0

const t0 = Date.now()
for (let s = 0; s < SHOES; s++) {
  const deck = shuffle(makeDeck())
  const remaining = [...full]
  const winners = []
  let hand = 0
  while (deck.length >= 6) {
    const flat = THEO
    const trans = transitionPredict(winners)
    let exact = null
    if (hand >= EXACT_FROM) {
      exact = exactOdds([...remaining])
      gains.push(dist2(exact, THEO))
      if ((OUT.find((w) => exact[w] === Math.max(exact.banker, exact.player, exact.tie))) !== 'banker') flips.push(1)
      else flips.push(0)
    }
    // 실제 딜
    const dealt = []
    const outcome = dealHand(deck, dealt)
    for (const v of dealt) remaining[v]-- // 빠진 카드 반영
    winners.push(outcome)
    // Brier (paired)
    const bF = brier(flat, outcome), bT = brier(trans, outcome)
    diffsTrans.push(bT - bF)
    bFlatSum += bF; bTransSum += bT; nAll++
    if (exact) {
      const bE = brier(exact, outcome)
      diffsExact.push(bE - bF)
      bExactSum += bE; nExact++
      wiggles.push(Math.sqrt(dist2(trans, THEO)))
    }
    hand++
  }
}
const secs = ((Date.now() - t0) / 1000).toFixed(1)

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
const se = (a) => {
  const m = mean(a)
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1) / a.length)
}

console.log(`시뮬레이션: ${SHOES}슈, ${nAll}판 (${secs}초)\n`)
console.log(`평균 Brier (낮을수록 정확):`)
console.log(`  이론값 고정        : ${(bFlatSum / nAll).toFixed(6)}`)
console.log(`  현재 구현 (전이)   : ${(bTransSum / nAll).toFixed(6)}  (이론값 대비 ${mean(diffsTrans) >= 0 ? '+' : ''}${mean(diffsTrans).toFixed(6)} ± ${se(diffsTrans).toFixed(6)})`)
console.log(`  정확 열거 (설계안) : ${(bExactSum / nExact).toFixed(6)}  (이론값 대비 ${mean(diffsExact).toFixed(7)} ± ${se(diffsExact).toFixed(7)})`)
console.log(`\n정확 엔진의 정보 이득 E[||q−이론||²] = ${mean(gains).toExponential(2)} (Brier 개선 기댓값)`)
console.log(`현재 구현의 표시 흔들림 ||추정−이론|| 평균 = ${mean(wiggles).toFixed(4)} (의미 없는 노이즈)`)
console.log(`정확 엔진이 1순위를 '뱅커' 외로 바꾼 판: ${mean(flips) * 100 === 0 ? '0' : (mean(flips) * 100).toFixed(2)}%`)
