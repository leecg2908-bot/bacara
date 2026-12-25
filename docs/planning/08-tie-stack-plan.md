# 연속 타이 결손 판정 설계안 (보류 과제)

- **작성**: 2026-12-25. 교차 검토(W2)에서 찾은 낮음 발견의 후속 설계다. 동작 변경 없이 설계만 적는다.
- **상태**: 구현됨(2026-12-25). readCells의 벌점을 제거하고 `BoardCell.faintTie` 표식을 남긴 뒤, compareMain이 후보별 기대 타이 칸을 비교하고 placeTies가 faint 칸을 선택적 타이 자리로 참작한다. 시험은 readBoard.test.ts와 crossCheck.test.ts에 있다.

## 문제

- `packages/vision/src/readCells.ts`의 결손 판정이 화면에 **보이는 타이 칸 수**와 집계의 **타이 횟수**를 비교한다: `cells.filter((cell) => cell.tieMark).length < ties`.
- 대로에서는 연속 타이가 같은 칸에 쌓인다(예: B T T …). 그러면 보이는 타이 칸 수 < 타이 횟수가 **슈가 끝날 때까지 참**이다.
- 그동안 초록 기운(`FAINT_TIE_SHARE` 이상, `TIE_SHARE` 미만)을 띤 칸이 하나라도 있으면 그 칸의 신뢰도가 0.5로 고정된다 → `minConfidence < 0.6` → reconcile이 5초마다 low-confidence hold를 반복해 자동 기록이 멈춘다.
- 잘못 기록하지는 않는다(보수적 동작). 가용성 문제라 심각도 낮음.

## 왜 국소 수정이 안 되는가

- readCells는 화면의 칸만 본다. 타이 횟수가 몇 개의 칸에 나뉘어 쌓였는지는 판의 순서를 알아야 하는데, 그 순서가 바로 decodeBigRoad가 복원하려는 답이다. 층이 거꾸로다.
- 겹친 타이의 숫자 표기는 현행 프로파일이 읽지 않고, 작은 화면에서는 읽어도 신뢰도가 낮다.
- `ties > 0`이면 타이 칸 1개만 요구하도록 완화하는 것은 이 판정의 원래 목적(흐려진 타이 감지, readBoard.test.ts "집계의 타이가 모두 보이면 확신한다")을 사실상 꺼 버려 반대 방향의 회귀다. 하지 않는다.

## 설계안: 벌점을 후보 비교 층으로 내린다

1. **readCells**: '빠진 타이' 벌점(0.5 고정)을 제거한다. 희미한 초록 기운이 있던 칸은 `BoardCell.faintTie: true` 표식으로만 남긴다.
2. **decodeBigRoad / crossCheck**: 후보 수열마다 타이가 놓이는 칸이 정해진다. 후보의 **기대 타이 칸 집합**과 화면의 `tieMark` 칸 집합을 비교한다.
   - 기대 칸인데 `tieMark`가 없고 `faintTie`면: 그 후보에 한해 타이로 보고 소폭 감점한다(흐려진 타이).
   - 보이는 `tieMark` 칸이 후보의 기대 칸에 없으면: 그 후보는 탈락(현행 `compareDerived` 허용치 방식 재사용).
   - 연속 타이로 칸 수가 줄어드는 것은 후보 자체에 들어 있으므로, '집계 대 화면' 비교에서 생기던 영구 오탐이 사라진다.
3. **reconcile**: 후보 비교가 신뢰도를 정하므로, faintTie 칸에 선제적 0.5 고정을 적용하지 않는다.

## 영향 파일(예상)

`readCells.ts`, `types.ts`(BoardCell.faintTie), `decodeBigRoad.ts` 또는 `crossCheck.ts`(기대 타이 칸 비교), `reconcile.ts`, `readBoard.test.ts`, `crossCheck.test.ts`.

## 시험 계획

- **red 재현**: 슈 'BTTPBBPB' + 임의 칸에 GREEN_TINGE 수준(readBoard.test.ts:15 참고)의 초록 번짐 → 현행 코드에서 minConfidence 0.5 고정과 hold 반복을 확인.
- **green**: 같은 입력에서 후보 비교 뒤 확정되고 hold가 없다. 타이 1회 슈의 기존 시험(흐려진 타이 감지)은 그대로 통과해야 한다.
- **회귀**: `VISION_VIDEOS` 실측 회귀(기존 34판 전부 일치 유지).
