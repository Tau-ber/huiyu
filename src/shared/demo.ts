// The offline sample has no database, network, clock or session state. Never
// treat a character's examples or an assistant's earlier answer as user facts.
import type { Message } from '../main/transport'
import { notePrefix } from './notes'
import { dailyAnswer } from './daily'

function profile(messages: Message[]) {
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
  const character = system.match(/^你是([^。\n]{1,48})/u)?.[1] ?? '星遥'
  // The app appends the actual mode and language instruction AFTER the card.
  const boundary = '请使用简体中文。你无法访问本机或执行操作。'
  const at = system.lastIndexOf(boundary)
  const head = at < 0 ? system : system.slice(0, at)
  const tail = at < 0 ? system : system.slice(at + boundary.length)
  const [options, facts = ''] = tail.split('用户确认的长期记忆：', 2)
  const memory = facts.split('\n').flatMap((s): string[] => {
    if (s.startsWith('- ')) return [s.slice(2).trim()]
    if (!s.startsWith(notePrefix)) return []
    try {
      const value = JSON.parse(s.slice(notePrefix.length))
      return typeof value === 'string' ? [value] : []
    } catch {
      return []
    }
  })
  const preferences = options.match(/^相处偏好：(.+)$/m)?.[1] ?? ''
  return {
    character,
    memory,
    programming: [...head.matchAll(/^模式：(陪伴|编程)/gm)].at(-1)?.[1] === '编程',
    stage: preferences.match(/相处阶段为([^，。]+)/)?.[1],
    quiet: /引导偏好为不主动追问|引导偏好为少追问/.test(preferences),
    proactive: /引导偏好为主动建议下一步/.test(preferences),
    warm: /语气偏好为温暖/.test(preferences),
    calm: /语气偏好为冷静克制|语气偏好为稍显克制/.test(preferences),
    terse: /篇幅偏好为只讲重点/.test(preferences),
    brief: /篇幅偏好为只讲重点|篇幅偏好为简明扼要/.test(preferences),
    detail: /篇幅偏好为详细分步|篇幅偏好为多举例子/.test(preferences),
  }
}

// Accept declarations, never a substring of a question, a refusal or a quote.
function nickname(text: string) {
  const name = text
    .trim()
    .match(
      /^(?:你好[，,！! ]*)?(?:以后|今后|这次|现在)?(?:请)?(?:叫我|我叫|称呼我为?|我的名字是|我的昵称是)\s*[“「"']?([\p{L}\p{N}_-]{1,32}?)[”」"']?\s*(?:吧|呀|啊)?[。.!！]*$/u,
    )?.[1]
  if (
    !name ||
    /^sk[-_]|token|api[-_]?key/i.test(name) ||
    /什么|怎么|哪个|谁|哪位|啥|如何|起床|吃饭|提醒|名字|吗|呢|么|可以|好吗|^你|^一下/.test(name)
  )
    return
  return name
}

const askName =
  /我叫(?:什么|啥|谁)|怎么(?:叫|称呼)我|怎么称呼|我是谁|叫我(?:什么|啥|谁)|我的(?:名字|称呼|昵称)|你还记得我吗/
const refrain = /(?:别|不要|不用|停止)(?:再)?(?:叫我|称呼我)/
const greeting = /^(?:你好呀?|嗨|哈[喽啰]|在吗|早上好|早安|晚上好|你是谁|hello|hi)[。！!？，?,～~]*$/i
const event = /一起|共同|我们|咱们|上次|昨天|之前/
const goal = /目标|计划|想学|在学|打算|希望能/
const planQuestion = /^(?:今天|接下来)(?:练|学|做)什么[呀呢？?。]*$/
const positive = /喜欢|偏爱|爱吃|爱喝|偏好|最爱/
const negative = /不(?:再|太)?(?:喜欢|爱|吃|喝)|讨厌|反感/

function recallTopic(input: string) {
  if (
    /^(?:你|您)(?:最|平时|通常)?(?:喜|爱|讨厌)/.test(input) ||
    /我的(?:目标|习惯|计划|偏好|喜好)是(?!什么)/.test(input)
  )
    return
  if (/共同经历|共同回忆|一起做过什么|我们做过什么|记得.*一起/.test(input))
    return (s: string) => event.test(s)
  if (/讨厌什么|不喜欢什么|不爱吃什么/.test(input)) return (s: string) => negative.test(s)
  if (/喜欢什么|爱吃什么|爱喝什么/.test(input)) return (s: string) => positive.test(s) && !negative.test(s)
  if (/我的喜好|我的偏好/.test(input)) return (s: string) => positive.test(s) || negative.test(s)
  if (/我的目标|学习目标是什么|之前的计划|想学什么|我有哪些目标/.test(input))
    return (s: string) => goal.test(s)
  if (/我的习惯|我的作息|我有什么习惯/.test(input)) return (s: string) => /习惯|每天|每周|通常/.test(s)
}

function cue(text: string) {
  if (text.length > 36) return
  const q = text.replace(/[，,!！。？?\s]/g, '').replace(/[吧呢呀啊哦嘛]+$/, '')
  if (
    /^(?:那|我们|请|再)?(?:上次|之前|刚才|上回|刚刚)(?:说到哪了|讲了什么|聊了什么|说了什么|做了什么|我们聊了什么)?$/.test(
      q,
    )
  )
    return 'recap'
  if (
    /^(?:那|这是|那是|所以)?(?:为什么|为啥|怎么回事|什么原因|怎么会这样)(?:这样|这么说|要这样做|这么做|会这样)?$/.test(
      q,
    )
  )
    return 'why'
  if (
    /^(?:能不能|请|再|那)?(?:换(?:一?个|一种|个别的)|再来一?个|还有别的|换种)(?:方法|思路|说法|例子|练习|方式|题)?(?:试试|吗|看看)?$/.test(
      q,
    )
  )
    return 'another'
  if (
    /^(?:好|那|请|再|可以|嗯)?(?:继续|接着|再来|下一步|然后|接下来|往下|再说说|接着聊)(?:说|讲|聊|练|上次的话题|刚才的|怎么做|下去)?$/.test(
      q,
    )
  )
    return 'next'
}

// A short, inert excerpt only. Avoid reproducing code, links or likely secrets
// in the assistant bubble. Long records stay in the memory editor.
function excerpt(text: string) {
  if (/https?:|密钥|密码|令牌|token|api[_ -]?key|bearer|sk-|\x60|[\r\n]/i.test(text)) return ''
  const chars = Array.from(
    text
      .slice(0, 160)
      .trim()
      .replace(/[。！!]+$/, ''),
  )
  return (
    chars
      .slice(0, 52)
      .join('')
      .replace(/[\\*_~<>[\]|]/g, '\\$&') + (chars.length > 52 ? '…' : '')
  )
}
function quotes(lines: string[], brief: boolean) {
  return lines
    .map(excerpt)
    .filter(Boolean)
    .slice(0, brief ? 1 : 3)
    .map((s) => '「' + s + '」')
    .join('、')
}

function conversation(history: string[]) {
  const cues = []
  for (const text of history) {
    const c = cue(text)
    if (c) cues.push(c)
    else if (
      /^(?:谢谢|好[的啊呀]?|嗯+|明白了|知道了|可以)[！。!]*$/.test(text) ||
      greeting.test(text) ||
      nickname(text)
    )
      continue
    else return { topic: text, cues }
  }
  return { topic: '', cues }
}

export function demoReply(messages: Message[]) {
  const p = profile(messages)
  const { character, memory, brief } = p
  const history = messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content.trim().slice(0, 4096))
    .reverse()
  const input = history.shift() ?? ''
  const follow = cue(input)
  const thread = conversation(history)
  const star = character === '白龙星遥' || character === '星遥'
  const voice = (dragon: string, reviewer: string, learner: string, plain = learner) =>
    star ? dragon : character === '澄海' ? reviewer : character === '小满' ? learner : plain
  const lastAddress = history.find((s) => refrain.test(s) || nickname(s))
  const muted = lastAddress && refrain.test(lastAddress)
  const confirmed = memory.map(nickname).find(Boolean)
  const current = nickname(input)
  const name = muted ? '' : confirmed || (lastAddress && nickname(lastAddress))
  const prefix = name ? name + '，' : ''
  const quiet = p.quiet || /别问|不要追问|不用问|不想说|别追问/.test(input)
  const ask = (question: string, otherwise = '') => (quiet || brief ? otherwise : question)
  const plus = (s: string) => (p.detail ? '\n\n' + s : '')
  const way = (focus: string, support: string, practice: string) =>
    p.terse ? focus : (p.warm ? support : '') + focus + plus(practice)
  const direct = directAnswer()
  if (direct) return direct

  function directAnswer() {
    const opener = !p.programming && dailyAnswer(input)
    if (opener) {
      const start = p.warm && !brief ? voice('本龙来试试。', '好，试试这个。', '好呀。', '好。') : ''
      return prefix + start + opener.answer + ask(opener.question)
    }
    if (refrain.test(input))
      return '好，先不用称呼。要改掉以后带入的称呼，也可以在「长期记忆」里编辑或停用。'
    if (current) {
      if (current === confirmed) return '好，' + current + '。你确认过的称呼也是这个。'
      const note = confirmed
        ? '已确认的称呼还没改。要换掉它，可以在「长期记忆」里核对后再改。'
        : '如果希望下次也用这个称呼，可以点消息下方的「记住」，核对后再保存。'
      return (
        voice(
          '好，' + current + '！本龙这回就这么叫你。',
          '好的，' + current + '。这次先用这个称呼。',
          '好呀，' + current + '。见到你真好。',
          '你好，' + current + '。',
        ) +
        '\n\n' +
        note
      )
    }
    if (/你叫(?:什么|啥)|你是谁/.test(input) && !askName.test(input))
      return prefix + '我是' + character + '。这里是本地模拟，用预设的例子聊天，没有连接模型。'
    if (askName.test(input)) {
      if (muted) return '你说过先不用称呼。我会先照办。'
      if (confirmed)
        return (
          voice('记得呀，你让我叫你', '你确认的称呼是', '你希望我叫你') +
          ' **' +
          confirmed +
          '**。' +
          (brief ? '' : '这是你确认过的记忆。')
        )
      if (name) return '这段对话里你说过“叫我 ' + name + '”。目前带入的记忆里没有这个称呼。'
      return '这次没有带入你的称呼。可以直接说“叫我……”告诉我。'
    }
    if (/^(?:请|帮我|你能)?(?:帮我)?(?:记住|保存到记忆)/.test(input))
      return prefix + '我没有自动保存这句话。可以点消息下方的「记住」，核对内容后再保存。'
    if (/关系如何|什么关系|相处阶段|有多熟/.test(input))
      return p.stage
        ? prefix + '这次你让我按「' + p.stage + '」的方式与你相处。'
        : '这次没有带入相处阶段，你可以在「相处」里选择是否分享。'

    const match = recallTopic(input)
    if (match || /^(?:你)?(?:还)?记得(?:我说过)?什么[吗呢？?。]*$/.test(input)) {
      const records = quotes(match ? memory.filter(match) : memory, brief)
      if (records) return prefix + '你确认过的记录里有' + records + '。'
      const told =
        match &&
        quotes(
          history.filter((s) => match(s) && !recallTopic(s) && !/[?？]|吗$/.test(s)),
          brief,
        )
      if (told) return prefix + '这段对话里你提过' + told + '。这次没有带入对应的确认记录。'
      return '这次没有带入相关记录。可以在「下次请求」里核对选中的记忆。'
    }
    if (
      /什么模型|哪个模型|调用模型|大模型|你能做什么|你能上网|联网|查天气|天气怎么样|运行一下|帮我运行|提醒我|帮我设置闹钟/.test(
        input,
      )
    )
      return '这里是本地模拟，只能按预设规则回应这次带入的文字。没有调用模型，也不能联网查询、运行代码或设置提醒。'
    if (/别给建议|不想听建议|只想倾诉|听我说|只想吐槽|就听听/.test(input))
      return (
        prefix +
        voice(
          '好，本龙听着。你慢慢说，不用把事情理顺了再讲。',
          '可以。先不分析，也不用急着给这件事下结论。',
          '嗯，我听着。想到哪里就说到哪里，停一停也可以。',
        )
      )
    if (follow === 'recap') {
      const past = memory.find((s) => event.test(s) && !nickname(s))
      if (past && /上次|上回/.test(input) && excerpt(past))
        return prefix + '你确认过的记录里有「' + excerpt(past) + '」。' + ask('想从哪个细节接着聊？')
      const prior = excerpt(thread.topic)
      if (prior)
        return (
          prefix +
          '这段对话里你提到「' +
          prior +
          '」。' +
          voice('我能接上的线索就在这里。', '更早的经过没有足够信息核对。', '我们可以从这里接着聊。')
        )
      const saved = quotes(
        memory.filter((s) => goal.test(s) || event.test(s)),
        true,
      )
      return saved
        ? '这次没有更早的对话，只带入了你确认过的记录' + saved + '。'
        : '这次没带上次的对话或相关记录。补一句当时聊到的事就能接上。'
    }
  }

  let topic = follow ? thread.topic : input
  let lead = prefix
  const plans = memory.filter((s) => goal.test(s) && !nickname(s) && !/取消|放弃|不想学|不再/.test(s))
  let beginPlan = false
  if ((follow && (!topic || (recallTopic(topic) && goal.test(topic)))) || planQuestion.test(topic)) {
    if (plans.length === 1 && (follow !== 'why' || thread.cues.length)) {
      beginPlan = (!topic || !planQuestion.test(topic)) && !thread.cues.length
      topic = plans[0]
      if (excerpt(topic)) lead += '你确认过的目标是「' + excerpt(topic) + '」。'
    } else if (plans.length > 1 && follow !== 'why')
      return (
        prefix +
        '有几条目标可选。' +
        quotes(plans, false) +
        '。' +
        ask('先从哪一条开始？', '选一条就可以开始。')
      )
  }
  if (!topic && follow && !p.programming) return prefix + '这次没带入可接续的内容。可以补一句刚才聊到的事。'
  const why = follow === 'why',
    another = follow === 'another'
  const next = follow === 'next' && !beginPlan
  // Cues are newest first. Switching examples starts a fresh sequence.
  const changeAt = thread.cues.indexOf('another')
  const changed = changeAt !== -1
  const recent = changed ? thread.cues.slice(0, changeAt) : thread.cues
  const advanced = next && recent.includes('next')
  // Prioritize a user's current energy over proposing another exercise,
  // even if the same sentence also mentions a learning goal.
  return daily() ?? examples() ?? japanese() ?? practice() ?? fallback()
  function daily() {
    if (/不想(?:学|练)|不打算学|不想听课|不想做计划/.test(topic))
      return prefix + '好，先把练习放下。' + ask('想换个话题吗？', '今天可以先歇一歇。')
    if (
      !/不累|不加班|不用加班|累加|累积|压力测试|麻烦你/.test(topic) &&
      /累|加班|疲惫|没力气|低落|不开心|心烦|烦躁|好烦|很烦|难过|焦虑|压力|沮丧|委屈|没精神|撑不住|断了一天|心情不好/.test(
        topic,
      )
    ) {
      const late = topic.match(/加班到[晚上凌晨]*[一二三四五六七八九十零\d:：]{1,6}点半?/)?.[0]
      const reason = late
        ? late + '，真够累的。'
        : /加班/.test(topic)
          ? '加班辛苦了。'
          : /累|疲惫|没力气/.test(topic)
            ? '累了就先歇一会儿。'
            : '听起来这会儿很不好受。'
      if (why)
        return (
          prefix +
          way(
            '已经很累的时候，连做个小决定都可能很费劲。',
            '我听见你说的辛苦了。',
            '所以把事情分开。现在只管让自己缓一缓，等有力气了，再想哪件事值得花时间。',
          )
        )
      if (another)
        return (
          prefix +
          way(
            '换个办法，想说的话说一半也行。',
            '不急，找不到合适的词也没关系。',
            '比如“今天我最希望有人理解的是……”到这里先停一下，愿意的话再补后半句。',
          )
        )
      if (next)
        return (
          prefix +
          (advanced
            ? '今天先停在这里也好。没说完的部分，可以等你想说了再讲。'
            : way(
                '先不急着解决。',
                '想停一停，我也陪你。',
                '从今天最在意的一件事开始，只说发生了什么，先不评判自己的表现。',
              ) +
              (p.terse || p.proactive
                ? ''
                : ask('今天最想被人听见的是哪一件事？', '我在听，想到哪儿说到哪儿就好。')))
        )
      if (p.terse)
        return (
          prefix +
          (late ? late + '，辛苦了。' : '辛苦了。') +
          voice('先歇一会儿。', '先暂停不紧急的事。', '今天就到这里吧。')
        )
      if (p.warm && brief)
        return (
          prefix +
          reason +
          voice(
            '本龙陪你坐一会儿。你不用找话说。',
            '我在听。现在不用解释，也不用想办法。',
            '先把今天放下吧。想说的时候，我就在这儿。',
          )
        )
      const rest = voice(
        '本龙陪你待一会儿。',
        '手头不紧急的事，可以等一等。',
        /日语/.test(topic) ? '日语歇一天，学过的也还算数。' : '想休息就休息，今天到这里也可以。',
      )
      if (p.proactive || p.detail)
        return (
          prefix +
          reason +
          rest +
          (p.detail
            ? '\n\n1. 先关掉手边不急的消息，让自己安静几分钟。\n2. 如果还惦记工作，只留一句明天从哪里开始。\n\n第二步也可以跳过。'
            : '手头的事先放一放，明天再接着看。')
        )
      return (
        prefix +
        reason +
        (p.calm ? '先停一会儿，等有力气再说。' : rest) +
        (star && !p.calm ? ask('想说说刚才发生了什么吗？', '不用急着说话。') : '')
      )
    }
    if (
      /终于.{0,60}(?:跑通|点亮|完成|做完|学会|通过|成功|搞定)|(?:板子|灯).{0,25}(?:点亮了|终于亮了)|点亮了.{0,15}(?:板子|灯)|好开心|好消息/.test(
        topic,
      )
    ) {
      const lit = /亮/.test(topic)
      if (why) return prefix + '那一刻值得留下来。下次遇到相似的问题，就有一份可以回头看的线索。'
      if (next || another)
        return (
          prefix +
          (another
            ? '也可以给刚才这一刻起个小标题，当作今天的纪念。'
            : '趁还记得，记下发生变化前的最后一个动作和你看到的结果。')
        )
      return (
        prefix +
        voice(
          lit
            ? '灯亮了！本龙想听现场版。' + ask('那一秒是先笑了，还是先去拍照？')
            : '听到这个，本龙也跟着高兴！',
          '真不错。可以把这次成功的条件记下来，方便下次复现。',
          '这份开心值得慢慢享受。今天先庆祝一下，再说下一件事。',
        )
      )
    }
  }
  function examples() {
    if (/def\s+append_id\s*\(v,\s*ids\s*=\s*\[\]\s*\)/.test(topic)) {
      if (why)
        return (
          lead +
          'Python 在定义函数时求一次默认值。两次省略 `ids`，拿到的就是同一个列表。第一次的 `append` 会改变它，第二次就看到了旧内容。'
        )
      if (another || advanced)
        return (
          lead +
          '再测一次调用方已经给了内容的情况。\n\n```python\nitems = [7]\nassert append_id(8, items) == [7, 8]\nassert append_id(9) == [9]\n```'
        )
      if (next)
        return (
          lead +
          '再测显式传入的空列表。用 `is None` 才能保留这个对象。\n\n```python\nitems = []\nassert append_id(3, items) is items\nassert items == [3]\n```'
        )
      const start = voice(
        '这次是默认列表悄悄留下了上一次的值。',
        '按这段写法推演，连续调用最容易复现。',
        '把默认列表想成两次都拿到的同一个篮子。',
      )
      return (
        lead +
        start +
        '默认列表在函数定义时就建好了。若函数会追加 v 并返回 ids，连调 `append_id(1)`、`append_id(2)`，第二次会得到 `[1, 2]`。\n\n```python\ndef append_id(v, ids=None):\n    if ids is None:\n        ids = []\n    ids.append(v)\n    return ids\n```' +
        (brief ? '' : '\n\n改完再连调，预期分别是 `[1]` 和 `[2]`。')
      )
    }
    if (/\.sort\(\)|(?:JS|JavaScript).*(?:数字|数值).*排序/i.test(topic) && !/python/i.test(topic)) {
      if (why && changed)
        return (
          lead +
          way(
            'JavaScript 的 sort 会修改原数组，所以先复制再排序。',
            '你留意到这一点很有用。',
            '把 values 和 sorted 各打印一次。预期前者仍是 `[3, 11, 1]`，后者为 `[1, 3, 11]`。',
          )
        )
      if (why)
        return (
          lead +
          way(
            'JavaScript 的默认排序先把数字转成字符串。“10”的首字符“1”排在“2”前。',
            '这里很容易凭直觉当成数字比较。',
            '比较函数返回负数时，左边的值排在前面。比如 2 − 10 等于 −8，因此 2 会排在 10 之前。',
          )
        )
      if (another || advanced)
        return (
          lead +
          (p.terse
            ? '要保留原数组，用 `[...values].sort((a, b) => a - b)`。'
            : (p.warm ? '换个更贴近日常开发的例子。' : '') +
              '如果还要保留原数组，可以先复制一份。\n\n```js\nconst values = [3, 11, 1]\nconst sorted = [...values].sort((a, b) => a - b)\n```\n\n预期 sorted 为 `[1, 3, 11]`，values 顺序不变。')
        )
      if (next)
        return (
          lead +
          (p.terse
            ? '回归用例加上负数和重复值，如 `[-1, 12, 2, 2]`。'
            : (p.warm ? '这回先猜一下结果，再看答案。' : '') +
              '再试试负数和重复值。\n\n```js\n[-1, 12, 2, 2].sort((a, b) => a - b)\n```\n\n预期是 `[-1, 2, 2, 12]`。')
        )
      const code = '[10, 2].sort((a, b) => a - b)'
      if (p.terse)
        return (
          lead +
          voice('默认比较字符串。', '默认按字符串排序。', '按数字排要给比较函数。') +
          '用 `' +
          code +
          '`，得到 `[2, 10]`。'
        )
      const compare = p.warm
        ? voice('本龙也觉得第一眼看着奇怪。', '这个反例选得好。', '这两个数刚好能看出区别。') +
          '默认按字符串排，“1”在“2”前。'
        : voice(
            '引擎没坏。默认按字符串排，“10”的“1”先于“2”。',
            '用这两个数就能复现。JavaScript 默认按字符串排序，“10”在“2”前。',
            '把 10 和 2 写在两张卡片上，像默认字符串排序那样先看首字符，“1”排在“2”前。',
          )
      return (
        lead +
        compare +
        '按数值升序可以这样写。' +
        '\n\n```js\n' +
        code +
        '\n```\n\n预期是 `[2, 10]`。' +
        plus(
          '1. 比较 10 和 2 时，10 − 2 是正数，10 排到 2 后面。\n2. 再试 `[3, 11, 1]`，预期是 `[1, 3, 11]`。',
        )
      )
    }
    if (/\b502\b|502错误|网关错误/.test(topic)) {
      if (why)
        return (
          lead +
          '502 说明网关没有拿到有效的上游响应。只靠状态码，没法区分连接失败、对端断开或更深层的服务异常。'
        )
      if (next || another)
        return (
          lead +
          (another
            ? '换个角度，按时间段对照失败率和发布记录。同一时间出现变化只是一条线索。'
            : '取一条失败请求和一条同路径成功请求，按请求 ID 对照两边的耗时和错误类型。记得先去掉凭据和个人信息。')
        )
      return (
        lead +
        voice('先别急着怪数据库。', '仅凭 502 无法定位到数据库。', '先把 502 当成一个线索。') +
        '用同一个请求 ID 对照网关和上游服务的脱敏日志。' +
        ask('是连接失败，还是读响应时断开？')
      )
    }
    if (/undefined|null|TypeError/i.test(topic)) {
      if (why)
        return (
          lead +
          '在 JavaScript 里，从 `undefined` 或 `null` 直接读取属性会抛出 TypeError。可选链遇到空值会停止读取。必填数据缺失时还得检查来源。'
        )
      if (another || advanced)
        return (
          lead +
          '如果用户信息必须存在，就在入口明确处理缺失状态。\n\n```ts\nif (user == null) {\n  throw new Error("缺少用户信息")\n}\n```'
        )
      if (next)
        return (
          lead +
          '做一次回归检查。分别传入 `undefined`、`{}` 和 `{ name: "小鱼" }`。以上面的展示逻辑为例，前两个预期是“未命名”，第三个是“小鱼”。'
        )
      return (
        lead +
        voice(
          '先看看点号左边的值，本龙先拿读取名字举例。',
          '先定位堆栈里第一处属性读取，核对该行对象是否为空。',
          '假设手里是张还没填好的名片，先看看名片本身在不在。',
        ) +
        '如果是 JavaScript 展示字段且允许缺省，可以这样写。\n\n```ts\nconst label = user?.name ?? "未命名"\n```' +
        (brief ? '' : '\n\n如果字段必填，还要检查数据入口。')
      )
    }
  }
  function japanese() {
    if (/日语|日本語|これを一つください|お水をください/.test(topic)) {
      const water = changed || topic.includes('お水')
      const checkout = thread.cues.filter((c) => c === 'another').length >= 2
      if (checkout && why) return lead + '「お会計」是结账，「お願いします」是礼貌地请对方帮忙。'
      if (checkout && next) return lead + '我来当店员。吃完了，试着用刚才的「お会計をお願いします」结账吧。'
      if (why)
        return (
          lead +
          (water
            ? way(
                '「お水」指水。「を」标出要的东西，「ください」表示礼貌地请求。',
                '这句和点菜其实很像。',
                '把「お水」换成「お茶」，说说“请给我茶”。',
              )
            : way(
                '「これ」是“这个”，「一つ」是一份，「ください」表示“请给我”。',
                '指着菜单就能说，不必先背整张菜单。',
                '把菜单换成货架上的一件东西，再用同一句话试一次。',
              ))
        )
      if (another)
        return (
          lead +
          (changed
            ? '这回练结账。「お会計をお願いします。」就是“麻烦结账”。'
            : way(
                '换成要水吧。「お水をください。」就是“请给我水”。',
                '我们换句更短的。',
                '端起杯子，试着不看字说一次。再放下杯子，回想刚才的发音。',
              ))
        )
      if (next)
        return (
          lead +
          (advanced
            ? '店员把东西送到了。这时可以说「ありがとうございます。」表示感谢。这一轮到这里就很完整了。'
            : way(
                '我来当店员。「いらっしゃいませ！」' + (water ? '试着要一杯水吧。' : '试着点一碗面吧。'),
                '慢慢来，说一半也可以。',
                water
                  ? '拿起杯子，先说「お水」，再接上「をください」。'
                  : '指着菜单上的那碗面，先说「これ」，再把后半句接上。',
              ))
        )
      if (/谢谢|感谢/.test(topic)) return lead + '日语里可以说「ありがとうございます。」向店员道谢。'
      if (/これを一つください|お水をください/.test(topic))
        return lead + '店员可以回答「はい、かしこまりました。」意思是“好的，明白了”。'
      if (p.terse)
        return (
          lead +
          voice('点单练一句。', '目标是点一次单。', '今天只学一句。') +
          '「これを一つください。」请给我一份这个。'
        )
      const first = p.warm
        ? voice(
            '本龙给你递菜单，咱们只试一句。',
            '我们慢慢来，先练一句点单就够了。',
            '找张喜欢的菜单吧。今天只练一句也很好呀。',
          )
        : voice(
            '先试试在面馆点单，本龙来拿菜单。',
            '把今天的目标定成独立点一次单。',
            '咱们从面馆里的一句话开始。',
          )
      return (
        lead +
        first +
        '指着菜单说「これを一つください。」就是“请给我一份这个”。' +
        (p.proactive ? '我来当店员，你可以直接试一句。' : ask('要不要我来当店员？')) +
        plus('1. 对着一句话读两遍。\n2. 遮住日文，指着菜单说一次。\n3. 只回看卡住的那几个字。')
      )
    }
  }
  function practice() {
    if (/陶艺|陶泥|陶土/.test(topic)) {
      if (changed && why) return lead + '叶脉的纹路能帮你观察泥面的软硬和按压力度。压得浅，纹路就淡。'
      if (changed && next)
        return lead + '再找一片纹路不同的叶子，把两种叶脉并排印在陶泥上，看哪些细节更清楚。'
      if (why)
        return (
          lead +
          '从小碗开始，可以把注意力放在手指的力度上。碗壁厚薄的变化，比一次学好几种造型更容易看出来。'
        )
      if (another)
        return (
          lead +
          '换成做叶片纹样。把一片叶子轻轻压进摊平的陶泥，再揭开看看叶脉。没有陶泥，也可以先在纸上画纹样。'
        )
      if (next)
        return (
          lead +
          (advanced
            ? '把练习前后的形状画在同一页，标出最满意的一处。下一次可以先从这里试起。'
            : '转着小碗摸一圈，找出最厚的一处。只把这一处捏薄一点，跟旁边比一比。')
        )
      return (
        lead +
        voice(
          '先让手指认识一下陶泥吧。',
          '陶艺先只练一件事，控制碗壁的厚薄。',
          '今天先捏一个能放在手心的小碗吧。',
        ) +
        '把小团陶泥搓圆，拇指在中间压个窝，边转边轻轻捏开。' +
        plus('手边还没材料时，找个小碗，画出它的侧面轮廓也可以。')
      )
    }
    if (/二分查找|二分搜索/.test(topic)) {
      if (why)
        return lead + '前提是数组有序。若中间值小于目标，左侧的值也都不够大，所以能连同中间值一起排除。'
      if (another || advanced)
        return lead + '换成找不存在的数。比如在 `[1, 3, 5]` 里找 4，最后候选区间应该为空。'
      if (next)
        return lead + '中间值是 5，小于 7。排除 5 和左边的数，只剩 `[7, 9]`。取靠左的中点就找到 7 了。'
      return (
        lead +
        voice(
          '二分查找最有意思的是每次都能排除一大片。',
          '先核对前提，数组要有序。',
          '在纸上写五个数，拿笔划掉不可能的那一段。',
        ) +
        '在 `[1, 3, 5, 7, 9]` 里找 7，先比较中间的 5 和目标。' +
        ask('哪一边可以划掉？')
      )
    }
    if (
      /报错|error|exception|代码|bug|堆栈|调试|崩溃/i.test(topic) ||
      (p.programming && !/想学|学习/.test(topic))
    ) {
      if (why)
        return (
          lead + '一次只改一个条件，再比较结果，才容易看出哪一步影响了现象。现在的信息还不足以确定根因。'
        )
      if (another)
        return (
          lead +
          '换用对照法。准备一份正常输入和一份失败输入，每次只替换一个字段，记录结果第一次发生变化的位置。'
        )
      if (next)
        return lead + '接着做一次回归检查。先用原输入，再测空值和一个正常输入，逐项对照实际结果与预期。'
      return (
        lead +
        voice(
          '先把线索缩到能看清的一小段。',
          '先找出最小复现条件。',
          '先写出一组“输入、预期、实际”对照。',
        ) +
        '如果有报错，只保留第一处相关代码和脱敏后的错误类型，去掉密钥和私人数据。' +
        ask('你预期这一步返回什么？')
      )
    }
    if (/学|备考|考试|练习|复习|计划|目标|安排|拖延|没动力|从哪开始|任务太多/.test(topic)) {
      const subject = topic.match(
        /(?:学(?:习)?|练习|复习|备考)(英语|法语|吉他|素描|画画|数学|算法|编程|摄影|钢琴|做饭|Python|TypeScript|JavaScript|C\+\+)/i,
      )?.[1]
      const label = subject ? '练' + subject : '今天的任务'
      if (why) return lead + '把第一步缩小，开始时就少一个决定。试过一次，再看哪一步真的需要更多时间。'
      if (another)
        return (
          lead +
          '换成反过来做。先看一个' +
          (subject ? subject : '相关') +
          '成品或例题，挑一处你想弄懂的地方，只模仿这一小段。'
        )
      if (next)
        return (
          lead +
          (advanced
            ? '最后留一句给下次的自己。“我已经能……，还想试……” 写到这里就可以收工。'
            : '接下来先把参考资料合上。凭记忆写出刚才的一步，再对照原文，只标出一处差别。')
        )
      return (
        lead +
        voice(
          label + '，先挑一处让你好奇的地方。给自己十分钟，做个能看到结果的小实验。',
          label + '，先定一个可以核对的终点。比如十分钟后，能独立复述一个例子的关键步骤。',
          label + '，先用五分钟。找一个最小的例子，跟着做一遍，卡住的地方画个圈就好。',
        ) +
        plus('1. 把材料翻到具体的一页。\n2. 只练这一页里的一个例子。\n3. 写下一句今天弄懂的事。')
      )
    }
  }
  function fallback() {
    if (greeting.test(input) || !input) {
      const hello = p.calm ? '你好。' : p.warm ? '见到你真好呀！' : '你好呀。'
      const intro = voice(
        '本龙今天值班，聊天和看代码都行。',
        '我们可以聊聊今天，也可以一起理清一段代码。',
        '今天不用贪多，一件小事也值得聊。',
        '这里是本地模拟。',
      )
      return (
        prefix +
        hello +
        '我是' +
        character +
        '。' +
        (brief ? '' : intro) +
        (p.proactive ? '从今天最想分享的一件小事开始吧。' : ask('今天想聊些什么？', '我在听。'))
      )
    }
    if (/^谢谢|^感谢/.test(input))
      return prefix + voice('不客气，本龙也很高兴。', '不客气。', '不用谢呀，慢慢来就好。')
    if (positive.test(topic) || negative.test(topic)) {
      const said = excerpt(topic)
      if (said)
        return (
          lead +
          '你说「' +
          said +
          '」。' +
          (why
            ? '这次只知道你说过的这一点，还不知道原因。'
            : next
              ? voice(
                  '本龙想听听，你第一次有这种感觉时发生的事。',
                  '可以聊聊最近的一次经历。',
                  '我在听。要是能想起一个具体的画面，从那里说起就好。',
                )
              : another
                ? '换个角度，想想你最喜欢的一种味道、声音或颜色，选一样聊就好。'
                : voice(
                    '本龙有点好奇。' + ask('是从什么时候开始的？', '可以慢慢说。'),
                    '我会按你这句话的意思接着聊。',
                    '关于这件事，我愿意听你慢慢说。',
                  ))
        )
    }
    if (why) return prefix + '我还没有足够的线索说明原因。可以补充当时发生了什么。'
    if (another) return prefix + '那就换个角度。从你最希望看到的结果讲起，先不急着找办法。'
    if (/[?？]|什么|怎么|如何|为什么|多少|能不能|请帮/.test(topic))
      return (
        prefix +
        '这个问题超出了本地模拟能回答的范围。我没有调用模型。可以试试聊学习安排，或一起看一个代码例子。'
      )
    const said = excerpt(topic)
    return (
      prefix +
      (said ? '你提到「' + said + '」。' : '') +
      voice(
        '本龙在听。' + ask('哪一段最想展开讲讲？'),
        '我在听。' + ask('当时最让你在意的是什么？'),
        '嗯，慢慢说就好。' + ask('想从哪个小细节说起？'),
      )
    )
  }
}
