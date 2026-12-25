import { defineMessages } from '../define.ts'

export const prediction = defineMessages({
  ko: {
    title: '다음 판 확률 추정 (실험)',
    notice: '추정치일 뿐입니다. 바카라의 각 판은 독립 시행이므로 지난 결과는 다음 결과에 영향을 주지 않습니다. 베팅을 권하지 않습니다.',
    empty: '판을 기록하면 추정치를 보여 줘요',
    sample: '{count}판 기록 기준',
    sampleFew: '기록이 적어 이론 확률에 가까워요',
    streak: '지금 {winner} {length}연속',
    google: {
      analyze: 'Google 모델로 분석',
      analyzing: '분석하는 중…',
      result: 'Google 모델 추정',
      needLogin: '로그인하면 Google 모델 분석을 쓸 수 있어요',
      unavailable: '지금은 모델 분석을 쓸 수 없어요. 위의 추정치를 봐 주세요.',
      notConfigured: '서버에 모델이 연결되지 않았어요. 위의 추정치를 봐 주세요.',
    },
  },
  en: {
    title: 'Next-round probability estimate (experimental)',
    notice: 'These are only estimates. Each baccarat round is independent, so past results do not affect the next one. This is not betting advice.',
    empty: 'Record a round to see estimates',
    sample: 'Based on {count} recorded rounds',
    sampleFew: 'Few records, so the values stay close to the theoretical probabilities',
    streak: 'Current streak: {winner} ×{length}',
    google: {
      analyze: 'Analyze with Google model',
      analyzing: 'Analyzing…',
      result: 'Google model estimate',
      needLogin: 'Sign in to use Google model analysis',
      unavailable: 'Model analysis is unavailable right now. Please use the estimates above.',
      notConfigured: 'The model is not connected on the server. Please use the estimates above.',
    },
  },
  'zh-Hans': {
    title: '下一局概率估计（实验）',
    notice: '这仅是估计值。百家乐每局相互独立，过去的结果不会影响下一局。不构成投注建议。',
    empty: '记录一局后即可查看估计值',
    sample: '基于已记录的{count}局',
    sampleFew: '记录较少，数值接近理论概率',
    streak: '当前连开：{winner} ×{length}',
    google: {
      analyze: '用 Google 模型分析',
      analyzing: '分析中…',
      result: 'Google 模型估计',
      needLogin: '登录后可使用 Google 模型分析',
      unavailable: '暂时无法使用模型分析，请参考上方的估计值。',
      notConfigured: '服务器尚未接入模型，请参考上方的估计值。',
    },
  },
})
