import { useState } from 'react'
import { ArrowRight, ClockCounterClockwise, ClockCountdown } from '@phosphor-icons/react'
import { backlog, canConfirmRemoval, views } from '../shared/backlog'
import { defaults, remaining, statusLabel, type Filters } from '../shared/inbox'
import { botName, inboxLimit, type Inbox, type Letter } from '../shared/social'
import { Modal } from './ui'
import './backlog.css'

type Props = {
  box: Inbox
  now: number
  drafts: Record<string, string>
  jump: (filter: Filters, m: Letter) => void
  discardPending: (ids: string[], version: number) => Promise<boolean>
  close: () => void
}
const time = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
function Address({ m }: { m: Letter }) {
  return (
    <>
      <span className="row backlog-address">
        <strong>
          <span className={'mail-dot ' + m.platform} />
          {botName[m.platform]} · {m.author}
        </strong>
        <small>{time(m.at)}</small>
      </span>
      <small>
        {m.demo ? '本地模拟' : '平台来信'} · {m.group ? '群聊' : '私聊'} {m.peer}
        {m.thread && ' · 话题 ' + m.thread}
      </small>
    </>
  )
}

type Review = { ids: string[]; version: number; demo: boolean; letters: Letter[] }
export function Backlog({ box, now, drafts, jump, discardPending, close }: Props) {
  const [source, selectSource] = useState<'live' | 'demo'>()
  const [picked, choose] = useState<string[]>([])
  const [review, confirm] = useState<Review>()
  const [busy, wait] = useState(false)
  const [failed, fail] = useState(false)
  const [notice, tell] = useState('')
  const data = backlog(box, drafts, now)
  const demo = source === 'demo'
  const kind = demo ? '模拟来信' : '平台来信'
  const candidates = source ? data[source] : []
  const chosen = candidates.filter((m) => picked.includes(m.id))
  const changed =
    failed || chosen.length !== picked.length || (review && !canConfirmRemoval(box, drafts, now, review))
  const blocked = !data.free && !data.clearable
  function show(next?: 'live' | 'demo') {
    selectSource(next)
    choose([])
    confirm(undefined)
    fail(false)
    tell('')
  }
  function revise() {
    choose(chosen.map((m) => m.id))
    confirm(undefined)
    fail(false)
  }
  async function commit() {
    if (!review || busy || changed) return
    if (!canConfirmRemoval(box, drafts, Date.now(), review)) return fail(true)
    wait(true)
    try {
      if (!(await discardPending(review.ids, review.version))) return fail(true)
      show()
      tell('已从本机移出 ' + review.ids.length + ' 条' + kind + '。')
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      title={review ? '核对移出清单' : source ? '选择' + kind : '处理积压'}
      close={() => {
        if (!busy) close()
      }}
    >
      {!source ? (
        <>
          <section className={'backlog-capacity' + (blocked ? ' blocked' : '')}>
            <div className="row spread">
              <strong>
                收件箱 {box.letters.length} / {inboxLimit}
              </strong>
              <span>
                空位 {data.free}　可清理 {data.clearable}
              </span>
            </div>
            <div className="backlog-meter" aria-hidden="true">
              <i style={{ width: ((box.letters.length - data.clearable) * 100) / inboxLimit + '%' }} />
              <i style={{ width: (data.clearable * 100) / inboxLimit + '%' }} />
            </div>
            <small>
              {blocked
                ? '已满，没有可自动腾出的位置。请先处理待办，后续来信可能被忽略。'
                : data.clearable
                  ? '新来信可自动替换已处理项，也可点下方数字查看后清理。'
                  : '三个平台共用收件箱。收到回复回执后，对应来信可自动让位。'}
            </small>
          </section>
          <div className="backlog-jumps">
            <button
              disabled={!data.earliest}
              onClick={() => jump({ ...defaults, status: 'pending', urgentFirst: true }, data.earliest)}
            >
              <ClockCountdown />
              <span>
                <strong>最早到期</strong>
                <small>
                  {data.earliest
                    ? botName[data.earliest.platform] + ' · ' + remaining(data.earliest.expiresAt! - now)
                    : '没有限时待办'}
                </small>
              </span>
              <ArrowRight />
            </button>
            <button
              disabled={!data.oldest}
              onClick={() => jump({ ...defaults, status: 'pending' }, data.oldest)}
            >
              <ClockCounterClockwise />
              <span>
                <strong>等待最久</strong>
                <small>
                  {data.oldest
                    ? botName[data.oldest.platform] + ' · ' + time(data.oldest.at)
                    : '没有待回复来信'}
                </small>
              </span>
              <ArrowRight />
            </button>
          </div>
          <table className="backlog-table" aria-label="各平台待办">
            <thead>
              <tr>
                <th>平台</th>
                {views.map((k) => (
                  <th key={k}>{statusLabel[k]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map(({ platform, cells }) => (
                <tr key={platform}>
                  <th scope="row">
                    <span className={'mail-dot ' + platform} />
                    {botName[platform]}
                  </th>
                  {cells.map(({ status, filter, count, first }) => (
                    <td key={status}>
                      {count ? (
                        <button
                          className={status === 'soon' || status === 'unknown' ? 'warning' : ''}
                          aria-label={botName[platform] + ' · ' + statusLabel[status] + ' ' + count + ' 条'}
                          onClick={() => jump(filter, first)}
                        >
                          {count}
                        </button>
                      ) : (
                        <span>0</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <small>点数字查看来信。「即将到期」和「有草稿」已计入「待回复」。</small>
          {notice && (
            <p className="backlog-success" role="status">
              {notice}
            </p>
          )}
          <div className="backlog-footer row">
            <strong className="grow">不再回复的来信</strong>
            {!data.live.length && !data.demo.length && <small>暂无可移出的待回复来信</small>}
            {!!data.live.length && (
              <button className="outline" onClick={() => show('live')}>
                选择平台来信
              </button>
            )}
            {!!data.demo.length && (
              <button className="outline" onClick={() => show('demo')}>
                选择模拟来信
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="backlog-guide">
            {review
              ? '将从本机移出以下 ' +
                review.ids.length +
                ' 条' +
                kind +
                '。移出后无法恢复，不会回复对方，也不会更改平台上的消息。'
              : '仅列出无草稿且未在拟稿的待回复' + kind + '，按接收时间从早到晚排列。勾选后还要核对。'}
          </p>
          <div className="backlog-list" key={review ? 'review' : 'select'}>
            {review
              ? review.letters.map((m) => (
                  <div key={m.id} className="backlog-check">
                    <Address m={m} />
                    <p>{m.text}</p>
                  </div>
                ))
              : candidates.map((m) => (
                  <label key={m.id} className="backlog-line row">
                    <input
                      type="checkbox"
                      checked={picked.includes(m.id)}
                      onChange={(e) =>
                        choose(e.target.checked ? [...picked, m.id] : picked.filter((id) => id !== m.id))
                      }
                    />
                    <span className="grow">
                      <Address m={m} />
                      <span className="clip" title={m.text}>
                        {m.text}
                      </span>
                    </span>
                  </label>
                ))}
            {!review && !candidates.length && <small>暂无可移出的{kind}。</small>}
          </div>
          {changed && !busy && (
            <p className="notice" role="alert">
              收件箱已更新或操作不可用，请重新核对清单。
            </p>
          )}
          <div className="backlog-footer row">
            {/* Keep the destructive action away from the previous button's click target. */}
            {review && (!changed || busy) && (
              <button className="outline danger" disabled={busy} onClick={commit}>
                确认移出本机
              </button>
            )}
            <small className="grow">已选 {picked.length} 条</small>
            <button disabled={busy} onClick={() => show()}>
              取消
            </button>
            {changed && !busy ? (
              <button className="outline" onClick={revise}>
                重新核对
              </button>
            ) : review ? (
              <button disabled={busy} onClick={revise}>
                返回修改
              </button>
            ) : (
              <button
                className="primary"
                disabled={!chosen.length}
                onClick={() =>
                  confirm({
                    ids: chosen.map((m) => m.id),
                    version: box.version,
                    demo,
                    letters: chosen,
                  })
                }
              >
                核对移出清单
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}
