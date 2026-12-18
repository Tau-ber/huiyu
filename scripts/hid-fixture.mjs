// Synthetic input only. Install before reloading the isolated test window.
// All helpers crossing this boundary must be contained in this function.
export function installSimulatedBoard({ revD = false, firstBusy = true, host = false } = {}) {
  const report = { reportId: 0, items: [{ reportSize: 8, reportCount: 64 }] }
  const writes = []
  const filters = []
  const board = Object.assign(new EventTarget(), {
    productName: revD ? 'SU7 Rev D Engineering' : 'SU7 G-ER.1 Engineering',
    vendorId: 0xcafe,
    productId: revD ? 0x4004 : 0x4006,
    collections: [{ usagePage: 0xff00, usage: 1, inputReports: [report], featureReports: [report] }],
    opened: false,
    async open() {
      this.opened = true
    },
    async close() {
      this.opened = false
    },
    async sendFeatureReport(id, bytes) {
      if (!this.opened || id !== 0 || bytes.length !== 64) throw Error('unexpected Feature write')
      writes.push(Array.from(bytes))
    },
    async receiveFeatureReport(id) {
      if (!this.opened || id !== 0) throw Error('unexpected Feature read')
      if (host) return new DataView(Uint8Array.from(await window.hostIdentity(writes.at(-1))).buffer)
      const response = Uint8Array.from(writes.at(-1))
      response.set([...new TextEncoder().encode(revD ? 'SU7-RevD' : 'SU7-GER1'), 9, 1, revD ? 3 : 5], 8)
      if (firstBusy && writes.length === 1) response[5] = 8 // Reject the first transaction as AUDIO_BUSY.
      return new DataView(response.buffer)
    },
  })
  const hid = Object.assign(new EventTarget(), {
    async requestDevice(request) {
      filters.push(request.filters)
      return [board]
    },
    trace: () => ({ writes, filters, opened: board.opened }),
    unplug() {
      hid.dispatchEvent(Object.assign(new Event('disconnect'), { device: board }))
    },
    raw(bytes, reportId = 0) {
      const buf = Uint8Array.from([42, ...bytes, 7, 7])
      const data = new DataView(buf.buffer, 1, bytes.length)
      board.dispatchEvent(Object.assign(new Event('inputreport'), { device: board, reportId, data }))
    },
    input([seq, kind, key, value]) {
      const bytes = new Uint8Array(64)
      bytes.set([83, 85, 55, 1, 0x80, 0, 0, 0, kind, key, value])
      const data = new DataView(bytes.buffer)
      data.setUint32(12, seq, true)
      board.dispatchEvent(Object.assign(new Event('inputreport'), { device: board, reportId: 0, data }))
    },
  })
  Object.defineProperty(navigator, 'hid', { value: hid })
}
