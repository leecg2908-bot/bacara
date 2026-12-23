import { defineMessages } from '../define.ts'

/** S-08 떠 있는 창 */
export const floating = defineMessages({
  ko: {
    title: '떠 있는 창',
    open: '떠 있는 창 열기',
    close: '떠 있는 창 닫기',
    failed: '떠 있는 창을 열지 못했어요. 다시 시도해 주세요',
    openBoard: '기록판 열기',
    recent: '최근 결과, 마지막이 최신: {list}',
    recentPair: '{winner}({pair})',
    noRounds: '아직 기록이 없어요',
    recorded: '{number}판 {winner} 기록',
    undone: '되돌렸어요. 지금 {count}판',
  },
  en: {
    title: 'Floating window',
    open: 'Open floating window',
    close: 'Close floating window',
    failed: 'The floating window could not be opened. Please try again',
    openBoard: 'Open board',
    recent: 'Latest results, newest last: {list}',
    recentPair: '{winner} ({pair})',
    noRounds: 'No rounds yet',
    recorded: 'Round {number}, {winner} recorded',
    undone: 'Undone. Rounds now: {count}',
  },
  'zh-Hans': {
    title: '浮动窗口',
    open: '打开浮动窗口',
    close: '关闭浮动窗口',
    failed: '无法打开浮动窗口，请重试',
    openBoard: '打开记录板',
    recent: '最近结果，最后一个为最新：{list}',
    recentPair: '{winner}（{pair}）',
    noRounds: '还没有记录',
    recorded: '已记录第{number}局 {winner}',
    undone: '已撤销，现在共{count}局',
  },
})
