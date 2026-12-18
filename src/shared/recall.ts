import type { Memory } from './api'
import type { BondSettings } from './bond'
import { fixedReason } from './priority'

export type Decision = { memory: Memory; included: boolean; reason: string }
type Match = { word: string; weight: number }
type Topic = { category: string; filter?: RegExp; alternative?: string }

// Generic conversation and boilerplate code are poor evidence for sending an
// unrelated fact. Never join the two sides of a removed phrase into a new word.
const separators =
  /我们|咱们|你们|一起|共同|经历|回忆|记得|之前|平常|上次|现在|今天|昨天|明天|平时|最近|以前|什么|哪些|(?:应该|需要|该|要|得)?(?:怎么|如何)|为什么|是否|多少|这个|那个|一下|一个|可以|帮我|关于|有关|适合|应该|比较|推荐|试试|尝试|需要|哪里|还是|哪家|哪种|两位|那份|这周|那只|合我|能否|聊聊|说说|想要|喜欢|讨厌|偏好|偏爱|习惯|作息|目标|计划|打算|工作(?!室)|职业|专业|学习|项目|开发|编程|程序|代码|报错|错误|问题|解决|修复|处理|版本|系统|每天|每(?=周[一二三四五六日天])|每周|第一次|第一个|完成|正在|自己|对话|名字|我|你|的|吗|呢|吧|呀|啊|了|在|是|和|想|请|聊|说|用|做|喝|吃|很|最|过(?!敏|滤|期|程|道)/g
const uninformative =
  /^(?:the|and|this|that|for|from|with|can|not|you|are|all|or|to|of|my|as|at|is|it|be|if|in|on|by|we|do|return|class|function|let|var|const|async|await|import|export|new|true|false|undefined|null|value|error|exception|code|test|bug|app|src|id|api|http|https|www|com|[0-9]+)$/i
const negatedPreference = /不(?:再|太|怎么)?(?:喜欢|爱|吃|喝|想要|偏爱)|讨厌|反感|厌恶|拒绝/
const positivePreference = /喜欢|偏爱|最爱|爱吃|爱喝/

function polarity(text: string) {
  return negatedPreference.test(text) ? -1 : positivePreference.test(text) ? 1 : 0
}

// Category fallback is restricted to direct recall requests. "一起修代码"
// and "帮我写个学习计划" do not ask for a shared event or a personal goal.
function intent(raw: string): Topic | undefined {
  if (raw.length > 100) return
  const q = raw
    .trim()
    .replace(/[，。！？,!?]+$/, '')
    .replace(/^(?:请|帮我|告诉我|你还记得|你记得|还记得|记得|说说|回忆一下|聊聊)+/, '')
    .replace(/^[，,\s]+/, '')
    .replace(/[吗呢呀啊吧]+$/, '')
  if (/^(?:偏好|喜好|习惯|作息|目标|计划|打算)$/.test(q)) return
  if (
    /(?:共同|一起|回忆|上次|我们做过)/.test(raw) &&
    (/^(?:还有什么|有哪些|我们有哪些|我们的|我们还有什么|我们有什么)?共同(?:经历|回忆)(?:有哪些|是什么)?$/.test(
      q,
    ) ||
      /^(?:我们|咱们)(?:上次|之前|曾经)?(?:一起)?做过(?:什么|哪些事|啥)$/.test(q))
  )
    return { category: '共同经历' }
  if (
    /^(?:我的|我有哪些|我有什么|我有啥)?(?:偏好|喜好)(?:有哪些|是什么)?$/.test(q) ||
    /^我(?:最|通常|平时)?(?:不?喜欢什么|讨厌什么)(?:东西)?$/.test(q)
  )
    return { category: '喜好' }
  if (/^我(?:最|通常|平时)?(?:不?爱吃什么|喜欢什么食物)$/.test(q))
    return { category: '喜好', filter: /吃|食物|口味|菜|饭|面包/ }
  if (/^我(?:最|通常|平时)?(?:不?喜欢什么|讨厌什么)(?:饮料|饮品)$/.test(q))
    return { category: '喜好', filter: /茶|咖啡|饮料|饮品|果汁|牛奶|可乐|喝/ }
  if (/^我(?:的|平时的)?(?:口味|饮食|餐饮)(?:偏好|喜好)(?:是什么|有哪些)?$/.test(q))
    return {
      category: '喜好',
      filter: /口味|饮食|甜|辣|咸|酸|苦|喝|吃|食|饭|菜|餐|茶|酒|咖啡|饮料|果汁|牛奶/,
    }
  if (/^我(?:最|通常|平时)?(?:不?喜欢什么|讨厌什么)(?:音乐|曲风|歌曲)$/.test(q))
    return { category: '喜好', filter: /音乐|乐队|曲|歌|乐器|演奏|听.{0,8}乐/ }
  if (/^我(?:正在|在|最近|之前)?(?:做|开发|参与|负责)的项目(?:有哪些|是什么)$/.test(q))
    return { category: '工作与学习', alternative: '目标', filter: /项目/ }
  if (/^我(?:最近|之前|现在|以后)?(?:想|打算|准备|计划)学(?:习)?(?:什么|啥)$/.test(q))
    return { category: '目标', filter: /(?:想|打算|准备|计划)学/ }
  if (/^我(?:之前|最近|现在|将来)?(?:打算|计划)做什么$/.test(q)) return { category: '目标' }
  if (/^(?:我的|我之前的|我有哪些|我有什么|之前的|还有什么)?(?:目标|计划|打算)(?:有哪些|是什么)?$/.test(q))
    return { category: '目标' }
  if (/^(?:我的|我有什么|我有哪些)?(?:习惯|作息习惯|作息)(?:有哪些|是什么|怎么样)?$/.test(q))
    return { category: '习惯' }
  if (/^我(?:的)?(?:工作|职业|专业|项目)(?:有哪些|是什么)$/.test(q))
    return {
      category: '工作与学习',
      filter: q.includes('项目') ? /项目/ : q.includes('专业') ? /专业/ : /职业|工作|工程师|程序员|上班/,
    }
}

// Split common grammatical endings at word boundaries. Keep the surrounding
// text separate: matching two characters buried inside two longer nouns is unsafe.
function pieces(text: string) {
  return (
    text
      .normalize('NFKC')
      .replace(/我(?:最|很|比较)?(?:不喜欢|喜欢|偏爱|爱吃|讨厌|习惯|打算|想学|在学)/g, ' ')
      .replace(
        /(?:还好|还在|好不好|怎么样|如何|在哪|怎么|好用|还行|好吃|好喝|好看|好玩|值得)(?=[吗呢呀啊吧了?？,，。!！\s]|$)/g,
        ' ',
      )
      .replace(
        /在([\p{Script=Han}]{2,6}?)(?:上|里|下|内|外|旁边|里面)(?=种|养|放|摆|挂|写|存|找|装|拍|买|画)/gu,
        ' $1 ',
      )
      .replace(separators, ' ')
      .replace(/(^|\s)学(?=[\p{Script=Han}]{2,})/gu, '$1')
      .match(/[\p{Script=Han}]{2,}|[a-z0-9][a-z0-9_+#-]*(?:\.[a-z0-9][a-z0-9_+#-]*)*/giu) ?? []
  )
}

// Words from the local ICU dictionary can establish the boundary of an
// already shared pair, never a relation between two disjoint strings.
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
// A duration on its own does not identify an activity.
const interval = /^[零一二两三四五六七八九十百半]*(?:分钟|小时|星期|个月|小时后)$/
const generic =
  /^(?:要求|准备|整理|参加|上班|周末时间|博物馆|图书馆|艺术馆|大桥|中心|大学|城市|工具|公开|情况|答案|方法|安排|看看|一起|时间|负责|开始|打算|需要|个人|生活|朋友|同事|资料|具体|搭配|任务|过程|内容|主要|家里|风险|环境|顺便|一般|通常|一般来说|那边|我家|地方|关系)$/
function index(text: string, segment = false) {
  const exact = new Set<string>()
  const pairs = new Set<string>()
  for (const raw of pieces(text)) {
    const word = raw.toLowerCase()
    exact.add(word)
    if (/\p{Script=Han}/u.test(word)) {
      for (let i = 1; i < word.length; i++) pairs.add(word.slice(i - 1, i + 1))
    }
  }
  if (segment && pairs.size && text.length <= 180) {
    for (const part of segmenter.segment(text)) {
      const term = part.segment
      if (term.length === 2 && pairs.has(term) && !generic.test(term)) exact.add(term)
    }
  }
  return { exact, pairs, text: text.normalize('NFKC') }
}

// Keep the longest contiguous excerpt instead of inflating a score with
// repeated characters. Two-character evidence must form a whole topic on
// at least one side, e.g. 乌龙茶 and 乌龙球 alone should not match.
function strongest(words: string[], wanted: ReturnType<typeof index>): Match | undefined {
  let best: Match | undefined
  function keep(word: string, weight: number) {
    if (!generic.test(word) && !interval.test(word) && (!best || best.weight < weight))
      best = { word, weight }
  }
  for (const word of words) {
    if (!/\p{Script=Han}/u.test(word)) {
      if (
        wanted.exact.has(word.toLowerCase()) &&
        !uninformative.test(word) &&
        word.split('.').some((piece) => piece.length >= 2 || /^[cr]$/i.test(piece))
      )
        keep(word, 14)
      continue
    }
    if (wanted.exact.has(word)) {
      keep(word, 12 + Math.min(word.length, 10))
      continue
    }
    for (let i = 0; i + 1 < word.length; i++) {
      if (!wanted.pairs.has(word.slice(i, i + 2))) continue
      const start = i
      while (i + 2 < word.length && wanted.pairs.has(word.slice(i + 1, i + 3))) i++
      const phrase = word.slice(start, i + 2)
      if (
        (phrase.length >= 3 || word === phrase || wanted.exact.has(phrase)) &&
        wanted.text.includes(phrase)
      )
        keep(phrase, Math.min(phrase.length, 10) + (wanted.exact.has(phrase) ? 3 : 0))
    }
  }
  return best
}

// Lexical hits always contain a query Han pair or a whole Latin identifier.
// This short-lived filter is a superset. It never selects a fact on its own.
// Keep this query-local. Avoid dynamic regexes and indexes containing drafts.
// Fall back to the original scan for long pasted content.
function prefilter(...indices: (ReturnType<typeof index> | undefined)[]) {
  const tokens = new Set<string>()
  let ascii = false
  for (const idx of indices) {
    if (!idx) continue
    if (idx.pairs.size + idx.exact.size > 48) return () => true
    for (const term of idx.pairs) tokens.add(term)
    for (const term of idx.exact) {
      if (/\p{Script=Han}/u.test(term)) continue
      ascii = true
      tokens.add(term)
    }
  }
  if (!tokens.size) return () => false
  const literals = [...tokens]
  return (text: string) => {
    const value = /[^\x20-\x7e\u4e00-\u9fff，。！？、\n\r\t]/.test(text) ? text.normalize('NFKC') : text
    const raw = ascii ? value.toLowerCase() : value
    for (const word of literals) if (raw.includes(word)) return true
    return false
  }
}

// Exclude attributed requests clause by clause. Keep the user's own part
// when another person's tastes or tasks appear in the same question.
const otherPerson =
  /(?:同事|朋友|同学|同桌|同伴|同屋|室友|邻居|同僚|家人|家属|父母|爸爸|妈妈|爸|妈|爷爷|奶奶|外婆|外公|哥哥|姐姐|弟弟|妹妹|孩子|小孩|儿子|女儿|老师|学生|领导|老板|客户|队友|伙伴|对象|男友|女友|男朋友|女朋友|丈夫|妻子|爱人|伴侣|配偶|老公|老婆|亲戚|别人|其他人|旁人|有人|网友|对方|(?:^|[^\p{Script=Han}]|听|问|替|给|是|说|有|帮)(?:他|她)|小[\p{Script=Han}]|老[\p{Script=Han}])(?:们)?(?:自己|平时|其实|最近|今天|昨天|之前|经常|曾经|正在|刚刚|特别|比较|最|不|很|也|只|还|更|就|总|都|在|曾|的|挺|想|爱)*(?:喜欢|爱|讨厌|偏爱|习惯|想|计划|打算|希望|准备|偏好|喜好|需要|不吃|不喝|去过|住在|去了|想去|学习|吃|喝|说|问|要|会|用|玩|买|学|对|做)/u
function attributed(text: string) {
  if (/与我无关|跟我无关|和我无关|不是我(?:自己)?(?:喜欢|想|爱|要|的)/.test(text)) return true
  if (/我(?:们)?(?:和|跟|与)|(?:和|跟|与)我(?:们)?(?:一起|都)|我们一起/.test(text)) return false
  return (
    otherPerson.test(text) ||
    /^(?:你|你们)(?:自己|平时|最|不|很|也|更)*(?:喜欢|讨厌|偏爱|习惯|想吃|想喝|爱吃|爱喝)/.test(
      text.trim(),
    ) ||
    /(?:给|为|帮|替)我?的?(?:朋友|同事|同学|家人|爸妈|他|她|别人|孩子)/.test(text)
  )
}

// A location embedded in a product, organisation or street name is often
// unrelated to a trip. Require a place boundary or a travel cue in that case.
const travel =
  /旅游|旅行|游览|游玩|出游|徒步|登山|到过|去过|爬过|逛过|攀登|出差|参观|打卡|住在|住过|搬到|到达|途经|路过|来过|去了|去爬/
const geography =
  /(?:山|峰|湖|江|河|岛|海|滩|港|湾|城|市|县|镇|村|省|州|岭|谷|峡|寺|塔|园|桥|公园|景区|古镇)$/
const travelContext =
  /^(?:过|沿岸|天气|景色|景区|美景|风景|风光|游玩|旅游|旅行|出游|登山|徒步|攻略|游记|路线|门票|拍照|游览|出发|看日|看雪|看海|做了什么|做过什么|看云|夜景|日出|日落|好玩|好看|山顶|海拔|景点|周边|附近|哪里|怎么|如何|什么|还有|那次|那天|这次|上次|之前|之后|以前|回来|那趟|的时候|那边|之行|一起|再去|吗|呢|吧|啊|呀|了|的|和|与|或|是|有|去|在|很|还|好冷|冷不冷)/
function ambiguousPlace(phrase: string, query: string) {
  let found = false
  for (let at = query.indexOf(phrase); at >= 0; at = query.indexOf(phrase, at + phrase.length)) {
    const suffix = query.slice(at + phrase.length)
    if (!/^[\p{Script=Han}]{2}/u.test(suffix)) return false
    if (
      !/^的?[\p{Script=Han}]{0,5}(?:好喝|好吃|口味|茶叶|大学|学院|银行|证券|公司|集团|汽车|啤酒|品牌)/u.test(
        suffix,
      ) &&
      travelContext.test(suffix)
    )
      return false
    found = true
  }
  return found
}

const relation =
  /(?:同学|同事|朋友|室友|邻居|[表堂][哥兄弟姐妹]|爸爸|妈妈|哥哥|弟弟|姐姐|妹妹|父亲|母亲|儿子|女儿|丈夫|妻子|亲戚|老公|老婆|师兄|师姐|师弟|师妹|同桌|同伴|家人|同屋|父母|舅舅|叔叔|阿姨|侄子|爷爷|奶奶|外公|外婆|男友|女友|男朋友|女朋友|实习生|老板|客户|甲方|姑姑|姑妈|姑父|姨妈|姨父|舅妈|婶婶|伯伯|伯母|姥姥|姥爷|爸妈)|(?<=我|我的)[爸妈哥弟姐妹]/
function actor(text: string) {
  const role = relation.exec(text.replace(/老([爸妈哥姐])/g, '$1$1'))?.[0]
  if (!role) return ''
  if (role === '爸妈') return '父母'
  if (role === '客户') return '甲方'
  if (role === '父亲') return '爸爸'
  if (role === '母亲') return '妈妈'
  return role.length === 1 ? role.repeat(2) : role
}

// Treat quoted source text as material to translate or explain. Pronouns and
// relational terms inside the source are not requests for personal details.
function generalQuestion(query: string) {
  const task = query.replace(/“[^“”]*”|「[^「」]*」|『[^『』]*』|"[^"]*"/g, ' ')
  const translation =
    /翻成|翻译|译成|译为|直译|意译|英译|中译|译文|怎么拼(?:写|[？?。，]|$)|(?:用|以)[\p{Script=Han}]{1,6}(?:语|文)(?:应该|要)?怎么说|(?:语|文)(?:中|里)?(?:应该|要)?(?:怎么|如何)(?:说|读|写|拼)(?:[？?。，]|$)/iu
  const explanation =
    /科普|原理|创作背景|(?<!自)定义|从.{0,10}角度解释|(?:区别|差异|异同)(?:是|有|在|如何|是什么|有哪些|在哪|[?？。!！]|$)|(?:什么|哪种)(?:植物|动物|物种)|(?:解释|讲解|介绍)(?:一下|下)?[^，。！？\n]{0,48}(?:为什么|怎么|如何|是什么|的作者|的起源)/
  const personal =
    /我(?:们|的|家|自己|平[时常]|常用|喜欢|爱|最|在[用学]|偏爱|惯用|之前|上次)|按(?:照)?(?:咱|我)|根据(?:咱|我)|结合(?:咱|我)|咱们|还记得/
  if (
    task !== query &&
    /润色|改写|改得|改成|校对|纠错|纠正语法|修改这|重写|提取关键词/.test(task) &&
    !personal.test(task)
  )
    return true
  if (translation.test(query)) {
    // "我喜欢…" can itself be the text to translate. Only allow explicit
    // references to something absent from the source, such as a saved title.
    return (
      /[：:\n]/.test(task) ||
      !(personal.test(task) && /书名|歌名|片名|名字|名称|标题|记住的|保存的/.test(task))
    )
  }
  // Separate knowledge and writing tasks from requests that refer back to
  // an actual possession, past event, or named project. “帮我” alone is not
  // personal context.
  const knowledge =
    /(?:全称|缩写|学名|别称|词源|音标|读音|发音|拼音|含义|释义|的意思|的由来|的历史|的起源|的原产地|的首都|人口|面积|海拔|(?:营养|热量)成分)|什么是|(?:是指|属于)(?:什么|哪)|(?:哪个|谁|哪种).{0,8}更(?:大|小|高|低|早|晚|快|慢|长|短|靠?[东西南北])|(?:怎么|如何)(?:用\s*[A-Za-z][A-Za-z0-9.+#-]*\s*.{0,20})?(?:判断|计算|实现|编写|求解|证明|遍历|排序|转为|转换|转成|解析|格式化)|(?:为什么|为何).{0,12}(?:会|能|有|要|是)/
  const classification =
    /是[^？?，。]{1,18}还是/.test(task) && !/今天|明天|喜欢|打算|想要|偏爱|选择|准备/.test(task)
  const creative =
    /(?:创作|编写|写|编|作|生成).{0,24}(?:一[首篇段则个封份]|短|小|古|现代|打油|广告|宣传|童话|科幻|儿童)?(?:诗|故事|小说|文案|歌词|童谣|寓言|笑话|散文|剧本|作文|对联|谜语)/
  if (
    !personal.test(task) &&
    !/项目|记忆|上回|那次|上次|来着|咱俩|常用|惯用/.test(task) &&
    !actor(task) &&
    (classification || knowledge.test(task) || creative.test(task))
  )
    return true
  return (
    /通用|适合(?:所有人|大众|大家)|(?:给|为|向|替)(?:客人|路人|陌生人|公众|读者)(?:介绍|说明|讲解|演示)/.test(
      task,
    ) ||
    (explanation.test(task) && !personal.test(task))
  )
}

// Detect explicit project labels only. A common job title or a recurring
// meeting is insufficient evidence that two records refer to the same team.
function jobFields(text: string): string[] {
  const labels = text.match(
    /设计|开发|研发|测试|销售|推广|商务|市场|运维|运营|财务|采购|法务|人事|产品|技术|美术|策划/g,
  )
  if (labels) return labels
  // Also accept free-form departments and disciplines directly attached
  // to a title, without maintaining a dictionary of every possible trade.
  const field =
    /(?:的|项目(?!的))([\p{Script=Han}A-Za-z]{2,8}?)(?:负责人|主管|经理|组长|对接人|联系人)/u.exec(
      text,
    )?.[1]
  return field && !/^(?:各自的?|具体|原来|目前|现在|新任|上一任|下一任|总的?)$/.test(field) ? [field] : []
}
function facets(text: string) {
  let mask = 0
  if (/负责|负责人|主管|经理|组长|对接人|联系人|谁接手|跟进|牵头/.test(text)) mask |= 1
  if (/会议|例会|开会|早会|周会|晨会|月会/.test(text)) mask |= 2
  if (/演示|汇报|展示|路演/.test(text)) mask |= 4
  if (/交付|截止|交稿|工期|验收/.test(text)) mask |= 8
  if (/依赖|包管理|包安装|装包|锁文件|[a-z]+-lock\./i.test(text)) mask |= 16
  if (/访问|内网|外网|登录|登陆|鉴权|连接|连不上|打不开|白名单|证书|[Vv][Pp][Nn]/.test(text)) mask |= 32
  if (/版本|运行时|[a-z][\w.+#-]*\s*v?\d+\.\d+/i.test(text)) mask |= 64
  if (/部署|发布流程|上线|构建|打包|编译/.test(text)) mask |= 128
  if (/数据库|数据表|存储引擎|(?:测试|开发|线上|生产|预发|正式)库/.test(text)) mask |= 256
  return mask
}

function projectScope(text: string) {
  const requested = facets(text)
  if (!requested && !text.includes('项目')) return
  const fields = jobFields(text)
  const query = text.normalize('NFKC').toLowerCase()
  const explicit =
    /[\p{Script=Han}a-z0-9_-]{2,}[」》”]?项目/u.test(query) &&
    !/哪些项目|哪几个项目|所有项目|各项目|各个项目|我的项目|的项目|这个项目|那个项目/.test(query)
  return (fact: string) => {
    if (!fact.includes('项目')) return
    const label =
      /^(?:(?:我们|我|公司|本组|团队)(?:刚刚|刚|最近|目前|正在)?(?:在|负责|接管|维护|开发|参与|跟进|接手|管理|做)?的?|[在给为])?\s*[「《“]?([\p{Script=Han}A-Za-z0-9_.-]{2,20}?)[」》”]?\s*项目/u.exec(
        fact.normalize('NFKC'),
      )?.[1]
    if (!label || /^(?:这个|那个|前端|后端|工作|个人|所有|每个|几个|一个|之前|当前|现在|代码)$/.test(label))
      return
    const details = fact.slice(fact.indexOf('项目') + 2)
    const noted = facets(details)
    const key = label.normalize('NFKC').toLowerCase()
    const pos = query.indexOf(key)
    const prefix = query.slice(0, Math.max(0, pos))
    const suffix = query.slice(pos + key.length)
    const extended =
      /^[\p{Script=Han}a-z0-9_-]{1,8}项目/u.test(suffix) &&
      !/^(?:项目|和|跟|与|或|、|及|还有|这?[两三四五六七八九十]个项目)/.test(suffix)
    const embedded =
      /^[」》”]?\s*(?:项目|的)/.test(suffix) &&
      /[\p{Script=Han}a-z0-9_-]$/u.test(prefix) &&
      !/(?:查|问|说|给|让|请|帮|找|看|和|与|跟|或|及|在|我|对比|比较|一下|知道|关于|提醒|负责|的|列出|接手|接管|管理|维护|参与|打不?开|访问|登录|部署|进入|到|连接|查询|介绍|回忆|记得)$/.test(
        prefix,
      )
    if (pos < 0 || extended || embedded) {
      // A person can own multiple projects. Preserve direct name lookups.
      const name =
        /(?:负责人|经理|组长|联系人|对接人)(?:是|为|[：:])([\p{Script=Han}]{2,4})(?:[，。、!！\s]|$)/u.exec(
          details,
        )?.[1]
      if (name && text.includes(name) && !/项目/.test(text)) return
      if (pos >= 0 && (extended || embedded)) return '项目不同'
      if (
        explicit ||
        (requested && noted && !/哪些项目|哪几个项目|所有项目|各项目|各个项目|我的项目/.test(text))
      )
        return '项目不同'
      return
    }
    if (requested && noted && !(requested & noted)) return '项目事项不同'
    if (requested & noted & 1 && fields.length) {
      const team = jobFields(details)
      if (team.length && !fields.some((f) => team.includes(f))) return '项目分工不同'
    }
    return requested & noted ? 'scoped' : 'same'
  }
}

// A family title alone does not imply that any attribute of that person
// should be disclosed. Narrow fallback to a directly requested property.
function familyDetail(text: string) {
  if (/喜欢.{0,4}花|最爱.{0,4}花|送.{0,10}花/.test(text))
    return /(?:喜欢|爱|偏好).{0,10}花(?!生|费|销|钱|样|纹)/
  if (/(?:喜欢|爱好|偏好)(?:什么|哪些|是啥)\s*$/.test(text.trim()))
    return /喜欢|爱[吃喝听看打玩去]|偏好|爱好/
  if (/忌口|饮食禁忌|不能吃|不吃什么|不要放|别放|要去掉|不能放|不能加/.test(text))
    return /不吃|不喝|不碰|忌口|过敏|不能吃|不能喝|不能碰|不耐受|要避开|不要放/
  if (/过敏|过敏原/.test(text)) return /过敏/
  if (/茶叶|茶名|什么茶|哪种茶/.test(text)) return /喝.{0,8}茶|茶叶|茶饮/
  if (/住(?:哪|在|什么|的)|在哪(?:里|儿)住|定居|常住/.test(text)) return /住在|住的|常住|定居|居住/
  if (/做什么的|干什么的|职业|什么工作/.test(text)) return /职业|工作|上班|任职|从事|在.{1,12}做.{2,}/
}

// An explicit title or a familiar short name narrows the owner, but neither
// should automatically grant access to all of that person's notes.
function nickname(text: string) {
  return /(?:^|给|请|帮|替|和|跟|与|同事|同学|朋友|室友|邻居|客户|老板|老师|队友)(?!老[爸妈哥姐]|小[学时孩组])([阿老小][\p{Script=Han}])(?=自己|平时|想|的|去|要|各|都|喜欢|平常|遛|生日|住|吃|喝|会|准备|负责|在|家|说|最|有)/u.exec(
    text,
  )?.[1]
}

function namedTopic(text: string, name: string, subject: string) {
  const rest = text.replaceAll(name, ' ').replace(relation, ' ')
  const words = index(rest)
  const terms = [...words.pairs, ...words.exact].filter(
    (t) => t !== subject && !generic.test(t) && !uninformative.test(t),
  )
  const pets = rest.match(/[狗猫兔鸟鱼]/g) ?? []
  return (fact: string) => {
    const details = fact.replaceAll(name, ' ').toLowerCase()
    return (
      terms.some((t) => details.includes(t)) ||
      pets.some((t) => details.includes(t)) ||
      (/电影|影片/.test(rest) && /电影|影片|看.{0,8}片/.test(details)) ||
      !!(facets(rest) & facets(details))
    )
  }
}

// Distinguish parts of an itinerary only when both sides have enough
// context. A place name by itself isn't evidence of a reservation.
function itinerary(text: string) {
  let mask = 0
  if (/住宿|酒店|宾馆|客房|旅馆|民宿|入住|退房|订房/.test(text)) mask |= 1
  if (/车次|列车|高铁|火车|车票|动车|航班|机票/.test(text)) mask |= 2
  if (/门票|演出|入场|演唱会|音乐会|剧场/.test(text)) mask |= 4
  return mask
}

const exam = /考试|考级|备考|考研|考证|考取|准备考/

const excluded =
  /(?:别|不要|不想|不用|不必|无需|不再|先不|不)(?:再|跟我|向我)?(?:提|聊|谈|说|讲|回忆|发送|带入|使用|用|分享|讨论|包含|考虑|推荐)|排除|除了|忽略/
// A saved form of address belongs to the speaker. A person with the same
// name, a quoted sentence, or an object's name is not a request for it.
function withoutQuotes(text: string) {
  return text
    .normalize('NFKC')
    .replace(/“[^“”]*”|「[^「」]*」|『[^『』]*』|‘[^‘’]*’|"[^"]*"|'[^']*'|\x60[^\x60]*\x60/g, ' ')
}

function asksName(original: string) {
  // Inspect the unsplit request. An explicit
  // exclusion after the noun ("我的名字不要提") must not leave a positive request.
  const source = withoutQuotes(original)
  if (
    /(?:不要|不想|不许|别|不用|无需|不必|禁止|避免|停止|不再|不准|不需要|不希望|隐去|隐藏|省略|去掉|删掉|匿名)[\s\S]{0,14}(?:称呼|名字|叫我|喊我|姓名|昵称|小名|全名|网名|外号|别名)/.test(
      source,
    ) ||
    /(?:称呼|名字|姓名|昵称|小名|全名|网名|外号|别名|叫我|喊我)[\s\S]{0,14}(?:不要|不想|不许|别|不用|无需|不必|禁止|避免|停止|不再|不准|不需要|不希望|隐去|隐藏|省略|去掉|删掉|保密|匿名)/.test(
      source,
    ) ||
    /(?:帮|给|替)我(?:重新)?(?:起|取|换)/.test(source)
  )
    return false
  const t = source.trim()
  // Positive boundaries stop "怎么称呼我的同学" and "怎么叫我外婆".
  const directAddress =
    /(?:怎么|如何|怎样|该|应该|平时|之前|以前|希望你|让你|记得)(?:来)?(?:叫我|喊我|称呼我)(?=才|比较|合适|最好|什么|啥|[好的]?[吗呢呀啊吧啦哇?？!,。！\s]|[好的]?$)/.test(
      t,
    )
  const identity =
    /我(?:原来|之前|平时|希望你|让你)?(?:叫|姓)(?:什么|啥|谁)|(?:叫我|喊我|称呼我)(?:什么|啥|谁)|(?:^|记得)我是谁/.test(
      t,
    )
  const possessive =
    /(?:我的|叫我的|对我的|我(?:之前|希望|喜欢|让你|平时)?用的)(?:名字|昵称|称呼|姓名|全名|小名|网名|外号|别名)/.test(
      t,
    )
  return directAddress || identity || possessive
}

// Require the attribute too when it is explicit. Composite questions can
// ask about multiple attributes, so do not force a single topic on them.
function personDetail(text: string, joint: boolean) {
  if (/还有|以及|顺便|另外|同时|和.{0,6}(?:生日|工作|喜好|爱好)/.test(text)) return
  if (!joint && /生日|出生/.test(text)) return /生日|出生|生于|诞辰/
  if (/(?:在哪|在什么地方|在何处|哪里|哪儿).{0,4}上班/.test(text))
    return /上班|任职|工作|就职|在.{1,10}(?:做|当|担任)/
  if (/(?:喜欢|爱|偏好)(?:吃|喝)(?:什么|啥)/.test(text)) return /吃|喝|点|喜好|偏爱|口味|爱好|喜欢/
}

function environments(text: string) {
  let mask = 0
  if (
    /(?<!预)(?:生产|正式)(?:环境|数据库|库|服|集群|区|端|站|和|与|、)|线上|\bprod(?:uction)?\b/i.test(text)
  )
    mask |= 1
  if (/预发(?:布)?|预生产|灰度|\bstag(?:e|ing)\b/i.test(text)) mask |= 2
  if (/测试(?:环境|数据库|库|服|集群|区|端|站|和|与|、)|联调|沙箱|\b(?:qa|uat|test|sandbox)\b/i.test(text))
    mask |= 4
  if (/开发(?:环境|数据库|库|服|集群|区|端|站|和|与|、)|本地环境|\bdev(?:elopment)?\b/i.test(text))
    mask |= 8
  return mask
}

// Recognise names next to an explicit relationship rather than guessing
// that every two-character noun in a sentence is someone's name.
function personTag(text: string) {
  const match = relation.exec(text)
  if (!match) return
  const rest = text.slice(match.index + match[0].length)
  return /^\s*(?![的和跟与也都很不在有想要是住买吃喝挑最说他她]|(?:平时|最近|喜欢|负责|经常|需要|正在|之前|一般|现在|演示))([\p{Script=Han}]{2,4}?)(?=的|在|做|是|开|负责|喜欢|有|擅长|生日|出生|爱|住|准备|要|说|想|会|不|用|点|喝|吃|教|给)/u.exec(
    rest,
  )?.[1]
}

// A single character is weak evidence. Only use a pet species if the
// question and the memory both describe the speaker's named pet.
function personalTopic(text: string) {
  const pet = /我(?:的|家|家的|养的)?(?:小|大|那只)?([猫狗兔鸟鱼])/.exec(text)?.[1]
  const petName = pet && /名字|叫什么|取名|毛色|起名/.test(text)
  const reading =
    /我.{0,8}(?:在读|在看|读的|看的).{0,4}(?:书|小说)|我.{0,8}(?:书|小说).{0,6}(?:读到|看到)/.test(text)
  if (!petName && !reading) return
  return (fact: string) => {
    if (petName && fact.includes(pet) && /叫|取名|名字|毛色|起名/.test(fact)) return '询问宠物信息'
    if (reading && /(?:阅读|读|看).{0,8}《/.test(fact) && !/电影|影片|电视剧|剧集|综艺|纪录片/.test(fact))
      return '询问阅读记录'
  }
}

function request(query: string) {
  const allow: string[] = [],
    deny: string[] = [],
    positive: string[] = [],
    negative: string[] = []
  const fragments = query.split(/[，。；！？,;!?\n]|但是|而是|(?:但|而|不过|可是)(?=我|你|他|她|朋友|同事)/)
  const personal = fragments.some((part) => /我/.test(part) && !actor(part) && !attributed(part))
  for (const fragment of fragments) {
    const pos = fragment.search(excluded)
    const followsSubject =
      allow.length && actor(allow[0]) && /^(?:给|帮|替)?[他她](?:们)?/.test(fragment.trim())
    if (!followsSubject && attributed(fragment) && (!actor(fragment) || personal)) {
      if (pos >= 0) deny.push(fragment.slice(pos))
      continue
    }
    if (pos < 0) allow.push(fragment)
    else {
      allow.push(fragment.slice(0, pos))
      deny.push(fragment.slice(pos))
    }
  }
  const text = allow.join(' ')
  const excludedText = deny.join(' ')
  for (const clause of allow) {
    const sign = polarity(clause)
    if (sign > 0) positive.push(clause)
    if (sign < 0) negative.push(clause)
  }
  const mixed = positive.length && negative.length
  const subject = actor(allow[0] ?? '')
  const bothParents =
    subject === '父母' ||
    /我[爸妈](?:和|与|跟|、)我?[爸妈]/.test(text) ||
    (!!subject && /(?:爸爸|妈妈|父亲|母亲)(?:和|与|跟|、)(?:爸爸|妈妈|父亲|母亲)/.test(text))
  const joint = bothParents || /我(?:们)?(?:和|跟|与)|对比|分别|各自|差在哪|比较|共同/.test(text)
  const own = /我|咱/.test(text) && (!subject || joint)
  const genericRequest = generalQuestion(query)
  const detail =
    !genericRequest &&
    !excludedText &&
    /^(爸爸|妈妈|父母|弟弟|哥哥|姐姐|妹妹|爷爷|奶奶|外[公婆]|姑[姑妈]|阿姨|舅舅|儿子|女儿|叔叔|姥[姥爷]|[堂表][哥姐弟妹])$/.test(
      subject,
    ) &&
    familyDetail(text)
  const project = !genericRequest && projectScope(text)
  const name = nickname(text)
  const trip = itinerary(text)
  const personalMatch = !excludedText && !genericRequest && own && personalTopic(text)
  const wanted = index(
    genericRequest ? '' : text.replace(/([\p{Script=Han}]{2,5})店(?=里|内|下单|点|买|写)/gu, '$1 '),
    own || !!subject || !!name || !!trip,
  )
  const avoid = excludedText ? index(excludedText) : undefined
  return {
    wanted,
    avoid,
    genericRequest,
    address: !genericRequest && asksName(query),
    environment: environments(text),
    person: subject && personTag(allow[0] ?? ''),
    personDetail: subject && personDetail(text, joint),
    peopleLookup: /关系|分别做|几[个位]|两[个位]|什么工作|同名|负责什么/.test(text),
    product: /品牌|牌子|型号/.test(text),
    personalMatch,
    detail,
    project,
    bothParents,
    nickname: name,
    trip,
    namedTopic: name && !joint ? namedTopic(text, name, subject) : undefined,
    compareLanguageExam: !avoid && own && joint && subject && exam.test(text) && /外语|语言/.test(text),
    possible: prefilter(wanted, avoid),
    subject,
    joint,
    own,
    travel: travel.test(text) || /天气|风景|风光|景点|门票|路线|海拔|日出|日落|景色|景区/.test(text),
    excludedText,
    topic: genericRequest ? undefined : intent(text),
    polarity: mixed ? 0 : polarity(text),
    positive: mixed ? index(positive.join(' ')) : undefined,
    negative: mixed ? index(negative.join(' ')) : undefined,
  }
}

export function decisions(
  memories: Memory[],
  settings: BondSettings,
  query: string,
  blocked: string,
  categoryOf: (text: string) => string,
): Decision[] {
  const included: Decision[] = [],
    excludedRows: Decision[] = []
  const ranked: {
    memory: Memory
    weight: number
    reason: string
    word?: string
    direct: boolean
    person?: string
  }[] = []
  const q = !blocked && settings.selective && query.trim() ? request(query) : undefined
  for (const memory of memories) {
    const category = memory.category ?? categoryOf(memory.text)
    const reject = (reason: string) => excludedRows.push({ memory, included: false, reason })
    const always = fixedReason(memory, settings, category)
    if (!memory.enabled) {
      reject('已停用')
      continue
    }
    if (blocked) {
      reject(blocked)
      continue
    }
    if (!settings.selective || always) {
      included.push({ memory, included: true, reason: always || '全部启用' })
      continue
    }
    if (!q) {
      reject('没有匹配')
      continue
    }
    if (q.genericRequest) {
      reject('通用问题')
      continue
    }
    const words = q.possible(memory.text) ? pieces(memory.text) : undefined
    if (
      q.avoid &&
      (q.excludedText.includes('记忆') ||
        q.excludedText.includes(category) ||
        (words && strongest(words, q.avoid)))
    ) {
      reject('已排除话题')
      continue
    }
    if (category === '称呼') {
      if (q.address && !/称呼|姓名|名字|昵称/.test(q.excludedText)) {
        ranked.push({ memory, reason: '询问称呼', weight: 30, direct: true })
      } else reject('未询问称呼')
      continue
    }
    const personal = q.personalMatch && q.personalMatch(memory.text)
    const tag = words && (q.peopleLookup || q.person || q.own || q.subject) && personTag(memory.text)
    const identified = tag && q.wanted.text.includes(tag)
    if (tag && q.person && !q.joint && q.person !== tag) {
      reject('姓名不同')
      continue
    }
    if (q.personDetail && !q.personDetail.test(memory.text)) {
      reject('人物事项不同')
      continue
    }
    const scope = words && q.project && q.project(memory.text)
    const project = scope === 'same' || scope === 'scoped'
    if (scope && !project) {
      reject(scope)
      continue
    }
    const lexical = words && strongest(words, q.wanted)
    const hit = identified && q.peopleLookup && !q.avoid && !lexical ? { word: tag, weight: 10 } : lexical
    const byCategory =
      q.topic &&
      (q.topic.category === category || q.topic.alternative === category) &&
      (!q.topic.filter || q.topic.filter.test(memory.text))
    const owner =
      (hit || byCategory || personal || q.detail || q.compareLanguageExam || project) &&
      (q.subject || q.own)
        ? actor(memory.text)
        : ''
    const isParent = q.bothParents && ['爸爸', '妈妈', '父母'].includes(owner)
    const family = q.detail && (isParent || owner === q.subject) && q.detail.test(memory.text)
    const selfExam =
      q.compareLanguageExam &&
      !owner &&
      /我/.test(memory.text) &&
      exam.test(memory.text) &&
      /语|雅思|托福|听力|口语/.test(memory.text)
    const scoped = scope === 'scoped' && !q.avoid
    if (!hit && !personal && !byCategory && !family && !scoped && !selfExam) {
      reject('没有匹配')
      continue
    }
    if (
      q.product &&
      !/型号|牌子|品牌|一(?:台|部|辆|只)|我(?:的|家|常用|用)|是[\p{Script=Han}]{2,}|[A-Za-z0-9]/u.test(
        memory.text,
      )
    ) {
      reject('缺少产品信息')
      continue
    }
    const environment = q.environment && environments(memory.text)
    if (environment && !(q.environment & environment)) {
      reject('环境不同')
      continue
    }
    const trip = q.trip && itinerary(memory.text)
    if (trip && !(q.trip & trip)) {
      reject('行程事项不同')
      continue
    }
    if (
      hit &&
      !family &&
      !project &&
      !trip &&
      !/地铁|公交|车次|航班|路线|视频|照片|相册|调色|剪辑|摄影|图像|文件|软件|工具/.test(hit.word) &&
      /\p{Script=Han}/u.test(hit.word) &&
      (((travel.test(memory.text) || geography.test(hit.word)) &&
        ambiguousPlace(hit.word, q.wanted.text)) ||
        (q.travel && ambiguousPlace(hit.word, memory.text)))
    ) {
      reject('地名语境不同')
      continue
    }
    if (
      q.subject &&
      hit &&
      (hit.word === q.subject || hit.word === owner) &&
      !byCategory &&
      !family &&
      ![...q.wanted.pairs].some((pair) => !hit.word.includes(pair) && memory.text.includes(pair))
    ) {
      reject('仅称谓相同')
      continue
    }
    const named = q.nickname && memory.text.includes(q.nickname)
    if (named && q.namedTopic && !project && !family && !q.namedTopic(memory.text)) {
      reject('仅昵称相同')
      continue
    }
    if (
      (q.nickname && !q.joint && !named) ||
      (q.bothParents && !isParent) ||
      (!q.bothParents &&
        q.subject &&
        !q.joint &&
        owner !== q.subject &&
        !(project && ['甲方', '同事'].includes(q.subject))) ||
      (!q.bothParents &&
        q.subject &&
        q.joint &&
        owner &&
        owner !== q.subject &&
        !q.wanted.text.includes(owner)) ||
      (!q.subject && q.own && owner && !identified && !named && /^(?:喜好|习惯|其他)$/.test(category))
    ) {
      reject('主语不同')
      continue
    }
    if (
      hit &&
      /^[\p{Script=Han}]{2}$/u.test(hit.word) &&
      ['《', '「', '“'].some((mark) => memory.text.includes(mark + hit.word)) &&
      !/这[本套份档个期]|那[本套份档个期]|作品|节目|名字|上线|更新|开播|发行/.test(q.wanted.text) &&
      !(['《', '「', '“'].some((mark) => q.wanted.text.includes(mark + hit.word)) && q.own) &&
      ![...q.wanted.pairs].some((pair) => pair !== hit.word && memory.text.includes(pair))
    ) {
      reject('仅名称相同')
      continue
    }
    if (category === '喜好') {
      if (!q.subject && !named && (q.polarity || byCategory) && attributed(memory.text)) {
        reject('主语不同')
        continue
      }
      const direction = polarity(memory.text)
      const opposite = direction > 0 ? q.negative : q.positive
      if (q.polarity < 0 && direction === 0 && !hit) {
        reject('没有匹配')
        continue
      }
      if (
        (q.polarity && direction === -q.polarity) ||
        (direction && opposite && words && strongest(words, opposite))
      ) {
        reject('偏好相反')
        continue
      }
    }
    const reason =
      personal ||
      (hit
        ? '匹配「' +
          (hit.word.length > 18 ? Array.from(hit.word).slice(0, 17).join('') + '…' : hit.word) +
          '」'
        : family
          ? '询问家人信息'
          : scoped
            ? '项目与事项相符'
            : selfExam
              ? '对比备考情况'
              : '询问' + category)
    ranked.push({
      memory,
      reason,
      weight: hit?.weight ?? 1,
      word: hit?.word,
      direct: !!(family || scoped || trip || personal),
      person: identified ? tag : undefined,
    })
  }
  // Compare sets of matching clues rather than counting repetitions. Bounded
  // bit masks let thousands of duplicate topics share a single comparison.
  if (q && ranked.length > 1 && !q.topic && !q.joint && q.wanted.pairs.size + q.wanted.exact.size <= 32) {
    const { nickname } = q
    const persons = ranked.filter((row) => row.person)
    const named = nickname && ranked.some(({ memory }) => memory.text.includes(nickname))
    const compareExam = exam.test(q.wanted.text) && q.wanted.pairs.size + q.wanted.exact.size < 32
    const terms = [
      ...q.wanted.pairs,
      ...[...q.wanted.exact].filter((term) => /^[a-z0-9]/.test(term)),
    ].filter((term) => !generic.test(term) && !uninformative.test(term))
    const groups = new Set<number>()
    const scores = ranked.map((row) => {
      const text = row.memory.text.normalize('NFKC').toLowerCase()
      let mask = compareExam && exam.test(text) ? 1 << terms.length : 0
      for (let i = 0; i < terms.length; i++) if (text.includes(terms[i])) mask |= 1 << i
      groups.add(mask)
      return mask
    })
    // No pruning for long or very heterogeneous questions. An explicit
    // comparison, repeated mention or named category can call for both facts.
    if (groups.size > 1 && groups.size <= 64) {
      const masks = [...groups]
      const weaker = new Set(masks.filter((a) => a && masks.some((b) => a !== b && (a & b) === a)))
      let next = 0
      for (const [i, row] of ranked.entries()) {
        const word = row.word
        if (
          word &&
          ((weaker.has(scores[i]) && !row.direct) ||
            (named && !row.memory.text.includes(nickname)) ||
            (persons.length === 1 && !row.person && persons[0].memory.text.includes(word))) &&
          (word.length > 2 || q.own || q.subject || named || /^[a-z0-9小老阿]/i.test(word)) &&
          q.wanted.text.indexOf(word) === q.wanted.text.lastIndexOf(word) &&
          !(row.memory.category && q.wanted.text.includes(row.memory.category))
        ) {
          excludedRows.push({ memory: row.memory, included: false, reason: '有更具体的匹配' })
        } else ranked[next++] = row
      }
      ranked.length = next
    }
  }
  ranked.sort((a, b) => b.weight - a.weight || (b.memory.updated ?? 0) - (a.memory.updated ?? 0))
  for (const [i, { memory, reason }] of ranked.entries()) {
    if (i < settings.maxRecall) included.push({ memory, included: true, reason })
    else excludedRows.push({ memory, included: false, reason: '已达上限' })
  }
  return included.concat(excludedRows)
}
