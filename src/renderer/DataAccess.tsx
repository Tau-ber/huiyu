import { useState } from 'react'
import { ShieldCheck } from '@phosphor-icons/react'
import { Modal, useApp } from './ui'
import type { Panel } from './ui'
import './data-access.css'

export function DataAccess() {
  const { s, run, open } = useApp()
  const [visible, show] = useState(false)
  const [confirm, ask] = useState<string>()
  const [busy, wait] = useState(false)
  const [message, report] = useState('')
  function close() {
    show(false)
    ask(undefined)
    report('')
  }
  function go(panel: Panel) {
    close()
    open(panel)
  }
  async function revoke(id: string) {
    wait(true)
    const response = await run({ op: 'revokeSharing', id })
    wait(false)
    ask(undefined)
    report(response.error ?? '已撤回。下次向该服务发送聊天时需要重新确认。')
  }
  const services = s.services.filter((m) => m.id !== 'demo')
  return (
    <>
      <button className="data-entry" onClick={() => show(true)}>
        <ShieldCheck aria-hidden />
        数据与授权
      </button>
      {visible && (
        <Modal title="数据与授权" close={close}>
          <div className="access-body">
            <section>
              <h3>模型会收到什么</h3>
              <p>
                本地模拟不联网。使用配置的模型服务时，客户端会向该地址发送人设、模式、本次问题和你允许带入的记忆、偏好及历史，用于生成回复。发送前点「核对」可逐项调整。
              </p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!s.reviewAll}
                  disabled={busy}
                  onChange={(e) => void run({ op: 'reviewAll', value: e.target.checked })}
                />
                每次发送聊天前都确认
              </label>
              {!services.length && <small>尚未配置模型服务。可以直接使用本地模拟。</small>}
              {services.map((m) => (
                <div key={m.id} className="access-service">
                  <div className="row spread">
                    <strong className="clip" title={m.name}>
                      {m.name}
                    </strong>
                    <small>{m.sharedRooms || 0} 个会话已授权</small>
                  </div>
                  <p>
                    {m.model} · {m.baseUrl}
                  </p>
                  {confirm === m.id ? (
                    <div className="access-confirm">
                      <p>
                        将撤回所有角色对此服务的聊天授权，并停止当前向它发起的聊天生成。设置、密钥与本地记录保留。已经发出的内容无法收回。
                      </p>
                      <div className="row end">
                        <button disabled={busy} onClick={() => ask(undefined)}>
                          取消
                        </button>
                        <button className="danger" disabled={busy} onClick={() => void revoke(m.id)}>
                          确认撤回
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="outline"
                      disabled={busy || !m.sharedRooms}
                      onClick={() => {
                        report('')
                        ask(m.id)
                      }}
                    >
                      撤回聊天授权
                    </button>
                  )}
                </div>
              ))}
              {message && (
                <p role="status" className="access-result">
                  {message}
                </p>
              )}
              <p>
                服务由你配置，数据处理地点、联系方式和留存规则请向服务方核实。避免提交敏感信息或未经授权的他人资料。密钥用于服务鉴权，可在模型服务中移除。
              </p>
              <button className="access-link" onClick={() => go('services')}>
                管理模型服务
              </button>
            </section>
            <section>
              <h3>本机资料</h3>
              <p>
                聊天、记忆、偏好、续聊便签和常用语保存在本机，保留至删除或更改。聊天库未单独加密。消息可以复制，在「会话选项」删除会话时同时移除关联便签。记忆可单独查看、更正、暂停或删除。删除一处不会清除历史、分支或备份中的副本。
              </p>
              <p>
                续聊便签仅存本机。导出加密备份时可选带上聊天常用语或社交常用回复，默认均不选。带入草稿后，只有手动发送的内容才会成为消息。
              </p>
              <div className="row">
                <button className="access-link" onClick={() => go('memory')}>
                  管理当前角色记忆
                </button>
                <button className="access-link" onClick={() => go('archive')}>
                  外观与备份
                </button>
              </div>
            </section>
            <section>
              <h3>社交消息</h3>
              <p>
                主动连接后，客户端会与所选平台交换认证和收发消息所需的资料。收件箱和草稿只在本次运行中暂存，主动断开或退出后清空。已选择保存的凭据需在平台设置中移除。
              </p>
              <p>
                模型拟稿会另行核对人设、来信与选定的历史。回复对方还需单独确认。聊天授权不控制拟稿、平台连接或消息投递。
              </p>
            </section>
          </div>
          <div className="row end">
            <button className="primary" onClick={close}>
              完成
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
