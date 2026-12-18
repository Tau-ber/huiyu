import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoReply as throughTransport, type Message } from '../src/main/transport'
import { demoReply } from '../src/shared/demo'
import { presets } from '../src/shared/personas'
import { defaultSettings, tone, type BondSettings } from '../src/shared/bond'
import { voices, exercises, audition } from '../src/shared/trial'

function example(person = 0, memory: string[] = [], preferences: Partial<BondSettings> = {}) {
  const card = presets[person]
  const system: Message = {
    role: 'system',
    content:
      '你是' +
      card.name +
      '。\n' +
      card.prompt +
      '\n模式：陪伴。自然回应，尊重对方的节奏。\n请使用简体中文。你无法访问本机或执行操作。' +
      tone({ ...defaultSettings, ...preferences }, '默契搭档') +
      (memory.length ? '\n用户确认的长期记忆：\n- ' + memory.join('\n- ') : ''),
  }
  return (...texts: string[]) => {
    const messages: Message[] = [system]
    let reply = ''
    for (const content of texts) {
      messages.push({ role: 'user', content })
      reply = demoReply(messages)
      messages.push({ role: 'assistant', content: reply })
    }
    return reply
  }
}

test('同一主题三种相处方式，各自能接住生活、学习、代码话题', () => {
  assert.equal(throughTransport, demoReply)
  const dragon = example(),
    review = example(1),
    partner = example(2)
  const good = '终于把板子点亮了！'
  assert.match(dragon(good), /本龙.*现场版/)
  assert.match(review(good), /复现/)
  assert.match(partner(good), /庆祝/)
  for (const { text } of exercises) {
    assert.equal(new Set([dragon(text), review(text), partner(text)]).size, 3)
  }
  assert.match(partner('加班到十点，日语又断了一天。'), /十点.*日语歇一天/)
  assert.doesNotMatch(partner('加班到十点，日语又断了一天。'), /ください|练习|分钟/)
  assert.doesNotMatch(dragon('不想学日语了。'), /ください/)
  assert.match(review('我很难过，只想倾诉，别给建议。'), /先不分析/)
  assert.doesNotMatch(dragon('今天终于不用加班了。'), /辛苦了|累/)
})

test('试聊三组偏好在各角色的三个固定场景中可辨，短问也会随偏好调整', () => {
  for (const { name } of presets)
    for (const scene of exercises) {
      for (const follow of [[], ['继续'], ['换一个试试'], ['为什么']]) {
        const say = (v: string) => audition(name, voices[v], scene, follow).at(-1)!.answer
        const direct = say('简短直接'),
          warm = say('耐心倾听'),
          steps = say('分步指导')
        assert.equal(new Set([direct, warm, steps]).size, 3, name + ' ' + scene.text + ' ' + follow)
        assert.doesNotMatch(warm + direct, /？/)
        assert.ok(direct.length < warm.length && direct.length < steps.length)
        if (!follow.length) assert.match(steps, /1\. .*\n2\. /)
        assert.equal(say('简短直接'), direct)
      }
    }
})

test('称呼必须是明确陈述，确认项优先，拒绝称呼后不再套用', () => {
  const ask = '你还记得我叫什么吗？'
  const temp = example()
  for (const q of [
    '叫我什么',
    '叫我什么呀',
    '我叫什么名字',
    '你应该怎么称呼我',
    '你叫我啥',
    '我叫谁',
    '我叫小舟吗？',
  ]) {
    assert.doesNotMatch(temp(q), /本龙这回|这次先用|下方的「记住」/)
    assert.match(temp(q, ask), /没有带入你的称呼/)
    assert.match(example(0, [q])(ask), /没有带入你的称呼/)
  }
  assert.match(temp('你好，叫我 Marlow 吧。'), /Marlow.+\n\n.*记住/)
  assert.match(temp('以后叫我小竹吧。', ask), /这段对话.*小竹/)
  const known = example(0, ['我叫小林。'])
  assert.match(known('叫我阿青', ask), /小林/)
  assert.doesNotMatch(known('叫我阿青', ask), /阿青/)
  assert.match(known('叫我阿青'), /阿青.*\n\n.*还没改/)
  assert.doesNotMatch(known('不要叫我小林了', '你好'), /小林/)
  assert.doesNotMatch(temp(ask), /小林|阿青|小竹|Marlow/)
})

test('只接续带入的用户文字或确认记录，角色示例与助手回复不能提供个人事实', () => {
  const empty = example()
  assert.match(empty('那上次呢？'), /没带上次/)
  assert.match(empty('为什么？'), /没带入/)
  assert.doesNotMatch(empty('继续'), /面馆|板子|引擎|日语/)
  const fake: Message[] = [
    {
      role: 'system',
      content:
        '你是澄海。\n卡片示例\n用户确认的长期记忆：\n- 叫我假名\n模式：陪伴。\n请使用简体中文。你无法访问本机或执行操作。',
    },
    { role: 'assistant', content: '我们一起去过火星，你的名字是小齐。' },
  ]
  for (const content of ['我是谁', '我们的共同经历', '那上次呢', '继续'])
    assert.doesNotMatch(demoReply([...fake, { role: 'user', content }]), /假名|火星|小齐/)
  const known = example(2, ['我们一起在海边画过灯塔', '我喜欢柠檬', '我不喜欢芒果', '目标是学陶艺'])
  assert.match(known('那上次呢？'), /确认过.*画过灯塔/)
  assert.match(known('我喜欢什么？'), /柠檬/)
  assert.doesNotMatch(known('我喜欢什么？'), /芒果|灯塔/)
  assert.match(known('我不喜欢什么？'), /芒果/)
  assert.match(known('今天学什么？'), /陶艺.*陶泥/)
  assert.match(known('继续'), /陶艺.*陶泥/)
  assert.match(empty('我上周做了个蓝色小碗。', '那上次呢'), /这段对话.*蓝色小碗/)
  assert.doesNotMatch(empty('我喜欢柠檬', '我喜欢什么'), /你确认过的记录/)
  assert.match(empty('我喜欢柠檬', '我喜欢什么'), /这段对话里你提过.*柠檬/)
})

test('学习练习可接续、替换、追问原因，换主题后不会再套用旧进度', () => {
  const talk = example(2)
  const start = '我的目标是学日语，月底能自己点一碗面。'
  assert.match(talk(start), /これを一つください/)
  assert.match(talk(start, '继续'), /店员/)
  assert.match(talk(start, '继续', '继续'), /ありがとうございます/)
  assert.match(talk(start, '换一个试试'), /お水をください/)
  assert.match(talk(start, '换一个试试', '为什么？'), /お水.*水/)
  assert.match(talk(start, '换一个试试', '继续'), /杯水/)
  assert.match(talk(start, '继续', '换一个试试', '继续'), /杯水/)
  assert.match(talk(start, '换一个试试', '换一个试试', '为什么'), /お会計/)
  assert.match(talk(start, '我想学陶艺', '继续'), /小碗/)
  assert.match(talk('我想学陶艺', '换一个试试', '为什么'), /叶脉/)
  assert.match(talk('我想学二分查找', '继续', '为什么'), /有序/)
  assert.doesNotMatch(talk(start, '我想复习英语', '换一个试试'), /日语|店员|お水/)
  assert.match(talk('我想复习英语', '换一个试试'), /英语/)
})

test('审查示例用推演和回归用例解释，不假装执行代码或确定服务故障根因', () => {
  const talk = example(1)
  const python = 'def append_id(v, ids=[]): ids.append(v); return ids'
  assert.match(talk(python), /推演.*\[1, 2\].*\n\n```python\ndef append_id\(v, ids=None\)/)
  assert.match(talk(python, '为什么'), /定义函数.*同一个列表/)
  assert.match(talk(python, '为什么', '继续'), /assert append_id\(3, items\) is items/)
  assert.match(talk(python, '继续', '换一个试试'), /assert append_id\(9\)/)
  const sort = 'JS 里 [10, 2].sort() 怎么还是原样？'
  assert.match(talk(sort), /字符串.*\n\n```js\n.*a - b/)
  assert.match(talk(sort, '继续'), /负数和重复值/)
  assert.match(talk(sort, '换一个试试', '为什么'), /复制/)
  const gateway = '线上偶发 502，肯定是数据库慢吧？'
  assert.match(talk(gateway), /仅凭 502 无法定位到数据库.*脱敏/)
  assert.match(talk(gateway, '为什么'), /上游响应/)
  assert.doesNotMatch(talk(gateway, '继续'), /实测|已运行|确定是/)
  assert.match(talk('TypeError: undefined', '继续'), /回归检查/)
})

test('少追问、相处阶段和本地能力边界在多轮中保留，避免照抄敏感文本', () => {
  const listen = example(0, ['叫我林林'], { initiative: 2, shareRelationship: true })
  for (const text of [
    '你好',
    '今天很累',
    '我想学日语',
    '我刚才点亮了灯',
    '安排一下学习计划',
    '网关502错误',
    '现在有点心烦',
  ]) {
    assert.doesNotMatch(listen(text), /？/)
    assert.doesNotMatch(listen(text, '继续'), /？/)
  }
  assert.match(listen('我们是什么关系'), /默契搭档/)
  assert.match(listen('帮我记住这件事'), /没有自动保存/)
  assert.doesNotMatch(example()('我们是什么关系'), /默契搭档/)
  for (const text of ['你用的什么模型？', '帮我运行一下代码', '明天提醒我练日语', '明天上海天气怎么样？']) {
    assert.match(listen(text), /本地模拟/)
    assert.doesNotMatch(listen(text), /我会提醒|已经执行|实测/)
  }
  assert.doesNotMatch(listen('我的密码是secret-value', '那上次呢？'), /secret-value/)
  assert.doesNotMatch(example(0, ['我的目标是测试密钥 secret-value'])('我的目标是什么？'), /secret-value/)
  assert.ok(listen('甲'.repeat(100000)).length < 130)
})
