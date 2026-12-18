import { useEffect, useState, type RefObject } from 'react'
import { ArrowsClockwise, Leaf, MoonStars } from '@phosphor-icons/react'
import { appendDaily, dailyTopics, localDay } from '../shared/daily'
import { useApp } from './ui'
import './daily.css'

const icons = [Leaf, MoonStars]
const today = () => localDay(new Date(Date.now()))

export function Daily({
  value,
  write,
  input,
}: {
  value: string
  write: (value: string) => void
  input: RefObject<HTMLTextAreaElement | null>
}) {
  const { s, toast } = useApp()
  const person = s.people.find((p) => p.id === s.person)!
  const [{ day, turn }, set] = useState(() => ({ day: today(), turn: 0 }))
  useEffect(() => {
    function refresh() {
      const day = today()
      set((old) => (old.day === day ? old : { day, turn: 0 }))
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  function insert(prompt: string) {
    const next = appendDaily(value, prompt)
    if (next === undefined) {
      toast('草稿过长，未添加话题。请先缩短内容。')
      return
    }
    write(next)
    input.current?.focus()
    if (next === value) input.current?.setSelectionRange(value.length, value.length)
  }
  return (
    <section className="daily-topics" aria-label="今日话题">
      <small>今日话题</small>
      <div aria-live="polite" aria-atomic="true">
        {dailyTopics(day, person, turn).map(({ title, prompt }, i) => {
          const Icon = icons[i]
          return (
            <button
              key={i}
              title={prompt}
              aria-description={'填入草稿 · ' + prompt}
              onClick={() => insert(prompt)}
            >
              <Icon weight="duotone" aria-hidden />
              {title}
            </button>
          )
        })}
      </div>
      <button
        className="daily-next"
        title="换一组话题"
        onClick={() => {
          const now = today()
          set({ day: now, turn: day === now ? turn + 1 : 0 })
        }}
      >
        <ArrowsClockwise aria-hidden />
        换一组
      </button>
    </section>
  )
}
