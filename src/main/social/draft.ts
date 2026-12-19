import type { DraftTone } from '../../shared/social'

// The renderer can select a fixed instruction. It cannot send the contents of
// the reply editor, an arbitrary additional prompt or a different recipient.
export const draftInstruction: Record<DraftTone, string> = {
  natural: '跟随角色平常的说话习惯，自然地回应来信。',
  short: '简短地回应来信。只写一句，先说重点，不展开解释。',
  warm: '体贴地回应来信。先接住对方的感受，再给一句具体的回应，不作空泛承诺。',
  ask: '先问一句。针对来信中还不清楚的一点，只问一个具体的问题，不替对方作决定。',
}

// Local examples are text messages, not the desktop chat demo (which may
// suggest opening the memory panel). Never quote an unknown incoming string.
export function sampleDraft(text: string, tone: DraftTone, preset: number | null) {
  const choose = (natural: string, short: string, warm: string, ask: string) =>
    ({ natural, short, warm, ask })[tone]
  const voice = (star: string, reviewer: string, learner: string, fallback: string) =>
    preset === 0 ? star : preset === 1 ? reviewer : preset === 2 ? learner : fallback
  if (/很累|好累|有点累|加班|难过|烦心|疲惫/.test(text))
    return choose(
      voice(
        '今天辛苦啦，先歇一会儿，消息不急着回。',
        '辛苦了。先休息，其他事明天再理。',
        '今天够辛苦了，今晚给自己留点时间吧。',
        '辛苦了，先好好休息。',
      ),
      '辛苦了，早点休息。',
      '忙了这么久，肯定很累吧。先坐下来歇一会儿，不用急着回我。',
      '你现在想说说今天的事，还是先歇一会儿？',
    )
  if (/日语|日文|五十音/.test(text))
    return choose(
      voice(
        '学日语呀，想先学点旅行时能直接用上的话吗？',
        '先定一个场景吧。你最常在哪儿用到日语？',
        '可以先挑一句喜欢的台词，今天只练这一句。',
        '你想先练日常对话，还是先学五十音？',
      ),
      '先从一句日常问候开始吧。',
      '想学就试试看呀。挑一句你喜欢的日语台词，慢慢跟读就好。',
      '你最想在哪个场景用上日语？',
    )
  if (/\.sort\(\)|数字排序/.test(text))
    return choose(
      voice(
        '这个坑我知道，默认会按字符串排。数字升序用 .sort((a, b) => a - b) 试试。',
        '默认排序先转成字符串。请用 .sort((a, b) => a - b) 按数字升序排列。',
        '试着给 sort 传一个比较函数吧，例如 .sort((a, b) => a - b)。',
        '默认按字符串排，数字升序可用 .sort((a, b) => a - b)。',
      ),
      '数字升序试试 .sort((a, b) => a - b)。',
      '这里确实容易混淆，默认按字符串排。想按数字升序，可以试试 .sort((a, b) => a - b)。',
      '你想按数字大小排，还是按字符串顺序排？',
    )
  if (/方便|周末|见面|几点|明天|周[一二三四五六日天]/.test(text))
    return choose(
      '你有大概的时间吗？我先看下安排。',
      '你几点方便？',
      '谢谢你想着我。你先说个方便的时间吧，我看看安排。',
      '你希望约在几点？',
    )
  return choose(
    voice(
      '收到啦，想听你再讲讲。',
      '收到，想先确认一下具体情况。',
      '我在听，慢慢说。',
      '收到，可以再说说吗？',
    ),
    '收到，明白了。',
    '谢谢你告诉我。我在听，想说多少都可以。',
    '你最想先聊哪一点？',
  )
}
