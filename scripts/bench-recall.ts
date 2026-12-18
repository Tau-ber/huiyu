// Synthetic data only. Exercise the same shared single-turn matcher used by
// preview and send, independent of React, Electron, storage and any model.
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { performance } from 'node:perf_hooks'
import type { Memory } from '../src/shared/api'
import { defaultSettings, guessCategory } from '../src/shared/bond'
import { decisions } from '../src/shared/recall'

const count = Number(process.argv[2] ?? 20_000)
if (!Number.isInteger(count) || count < 1000 || count > 100_000) throw Error('条数限 1000 至 100000。')
const settings = { ...defaultSettings, selective: true }
const themes = [
  ['共同经历', '我们一起坐过长途火车，在海边看日出，画了一幅水彩画。'],
  ['工作与学习', '我为仓库写了分批清理日志的脚本，使用 TypeScript 和 Node.js。'],
  ['喜好', '我喜欢周日喝一杯温热的柠檬蜂蜜水，少糖。'],
  ['其他', '在图书馆预约到新的摄影画册，接下来准备学习构图。'],
  ['习惯', '我习惯清晨先慢跑半小时，然后再吃一碗热面。'],
  ['目标', '今年计划坚持写旅行笔记，在春天去看樱花和瀑布。'],
  ['共同经历', '我们在上个周末调试了键盘的串口连接，最后换了数据线。'],
  ['工作与学习', '我开发小工具用 Vue.js 和 SQLite，后端采用 Go。'],
]
const memories: Memory[] = Array.from({ length: count }, (_, i) => {
  const [category, text] = themes[i % themes.length]
  return {
    id: String(i),
    text: text + ' 样本 ' + i + (i % 487 === 0 ? '，听了长笛演奏。' : ''),
    category,
    updated: 1000 + i,
    enabled: true,
  }
})
const select = (q: string, data = memories) => decisions(data, settings, q, '', guessCategory)
function measure(fn: (i: number) => void) {
  for (let i = 0; i < 3; i++) fn(i)
  const samples = Array.from({ length: 21 }, (_, i) => {
    const start = performance.now()
    fn(i)
    return performance.now() - start
  }).sort((a, b) => a - b)
  return { p50: +samples[10].toFixed(2), p95: +samples[19].toFixed(2) }
}
const first = performance.now()
const cold = select('长笛演奏')
const firstMs = +(performance.now() - first).toFixed(2)
assert.equal(cold.length, count)
assert.equal(
  cold.filter((row) => row.included).length,
  Math.min(settings.maxRecall, Math.ceil(count / 487)),
)
assert.equal(cold[0].memory.id, String(Math.floor((count - 1) / 487) * 487))
const typing = ['今天', '今天聊长', '今天聊长笛', '今天聊长笛演', '今天聊长笛演奏', '今天聊长笛演奏吧']
const result = {
  node: process.version,
  platform: process.platform,
  cpu: cpus()[0]?.model,
  count,
  meanLength: +(memories.reduce((n, m) => n + m.text.length, 0) / count).toFixed(1),
  firstMs,
  unmatched: measure(() => {
    select('要去雪山徒步吗')
  }),
  sparse: measure(() => {
    select('聊聊长笛演奏')
  }),
  frequent: measure(() => {
    select('使用 TypeScript')
  }),
  category: measure(() => {
    select('我们一起做过什么')
  }),
  negative: measure(() => {
    select('不要提串口，聊聊长笛演奏')
  }),
  typingPair: measure((i) => {
    const query = typing[i % typing.length]
    const selected = select(query).filter((row) => row.included)
    const preview = select(query)
    assert.equal(preview.length, count)
    assert.equal(preview.filter((row) => row.included).length, selected.length)
  }),
  freshRows: measure(() => {
    select(
      '长笛演奏',
      memories.map((row) => ({ ...row })),
    )
  }),
}
console.log(JSON.stringify(result, null, 2))
