// マイク入力（16kHz/16bit/モノラルPCMに変換）と、PCM音声の再生。
// iPhoneのSafariでは音の再生とマイクを同じAudioContextで扱い、
// 最初のタップでこのAudioContextを起動しておく必要がある。

let ctx: AudioContext | null = null

export function getAudioContext() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new AC()
  }
  return ctx
}

/** ユーザー操作の中で呼ぶ（iPhoneの自動再生制限を解除する） */
export async function unlockAudio() {
  const c = getAudioContext()
  if (c.state !== 'running') await c.resume()
  // 無音を一瞬鳴らして再生を有効化
  const buf = c.createBuffer(1, 1, 22050)
  const src = c.createBufferSource()
  src.buffer = buf
  src.connect(c.destination)
  src.start()
}

const TARGET_RATE = 16000
const PRE_ROLL_MS = 300

class Mic {
  private stream: MediaStream | null = null
  private node: ScriptProcessorNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private preRoll: Int16Array[] = []
  private preRollSamples = 0
  private listener: ((pcm: Int16Array) => void) | null = null
  /** 直近の入力音量（0〜1）。録音ボタンの波紋表示に使う */
  level = 0

  get active() {
    return !!this.stream
  }

  async open() {
    if (this.stream) return
    const c = getAudioContext()
    if (c.state !== 'running') await c.resume()
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    })
    this.source = c.createMediaStreamSource(this.stream)
    this.node = c.createScriptProcessor(4096, 1, 1)
    const inRate = c.sampleRate
    this.node.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0)
      let sum = 0
      for (let i = 0; i < input.length; i += 4) sum += input[i] * input[i]
      this.level = Math.min(1, Math.sqrt(sum / (input.length / 4)) * 6)
      const pcm = downsample(input, inRate)
      if (this.listener) {
        this.listener(pcm)
      } else {
        this.preRoll.push(pcm)
        this.preRollSamples += pcm.length
        const max = (TARGET_RATE * PRE_ROLL_MS) / 1000
        while (this.preRoll.length > 1 && this.preRollSamples - this.preRoll[0].length >= max) {
          this.preRollSamples -= this.preRoll.shift()!.length
        }
      }
      // 出力は無音
      e.outputBuffer.getChannelData(0).fill(0)
    }
    this.source.connect(this.node)
    this.node.connect(c.destination)
  }

  /** 録音開始。直前0.3秒分も含めて渡す（押した瞬間の言い出しを取りこぼさないため） */
  listen(fn: (pcm: Int16Array) => void) {
    for (const chunk of this.preRoll) fn(chunk)
    this.preRoll = []
    this.preRollSamples = 0
    this.listener = fn
  }

  unlisten() {
    this.listener = null
  }

  close() {
    this.level = 0
    this.listener = null
    this.node?.disconnect()
    this.source?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.node = null
    this.source = null
    this.preRoll = []
    this.preRollSamples = 0
  }
}

export const mic = new Mic()

function downsample(input: Float32Array, inRate: number): Int16Array {
  const ratio = inRate / TARGET_RATE
  const outLen = Math.floor(input.length / ratio)
  const out = new Int16Array(outLen)
  let pos = 0
  for (let i = 0; i < outLen; i++) {
    const next = Math.floor((i + 1) * ratio)
    let sum = 0
    let n = 0
    for (let j = Math.floor(pos); j < next && j < input.length; j++) {
      sum += input[j]
      n++
    }
    pos = next
    const v = Math.max(-1, Math.min(1, n ? sum / n : 0))
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff
  }
  return out
}

export function concatPcm(chunks: Int16Array[]) {
  const len = chunks.reduce((a, c) => a + c.length, 0)
  const out = new Int16Array(len)
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

/** 順番に再生するプレイヤー（24kHz/16bit PCM） */
class Player {
  private queue: Promise<AudioBuffer | null>[] = []
  private current: AudioBufferSourceNode | null = null
  private running = false
  private generation = 0
  private idleResolvers: (() => void)[] = []
  onStart: (() => void) | null = null

  get playing() {
    return this.running
  }

  /** 合成中のPromiseをそのまま積める（合成と再生を並行させるため） */
  enqueue(pcm: Promise<ArrayBuffer | null>, rate = 24000) {
    const c = getAudioContext()
    this.queue.push(
      pcm.then((data) => {
        if (!data || data.byteLength < 2) return null
        const samples = new Int16Array(data, 0, Math.floor(data.byteLength / 2))
        const buf = c.createBuffer(1, samples.length, rate)
        const ch = buf.getChannelData(0)
        for (let i = 0; i < samples.length; i++) ch[i] = samples[i] / 0x8000
        return buf
      }).catch(() => null),
    )
    if (!this.running) void this.run()
  }

  private async run() {
    this.running = true
    const gen = this.generation
    while (this.queue.length && gen === this.generation) {
      const buf = await this.queue.shift()!
      if (gen !== this.generation) break
      if (!buf) continue
      await new Promise<void>((resolve) => {
        const c = getAudioContext()
        const src = c.createBufferSource()
        src.buffer = buf
        src.connect(c.destination)
        src.onended = () => resolve()
        this.current = src
        this.onStart?.()
        this.onStart = null
        src.start()
      })
      if (gen === this.generation) this.current = null
    }
    if (gen === this.generation) {
      this.running = false
      const rs = this.idleResolvers
      this.idleResolvers = []
      rs.forEach((r) => r())
    }
  }

  stop() {
    this.generation++
    this.queue = []
    try {
      this.current?.stop()
    } catch {
      /* already stopped */
    }
    this.current = null
    this.running = false
    this.onStart = null
    const rs = this.idleResolvers
    this.idleResolvers = []
    rs.forEach((r) => r())
  }

  whenIdle() {
    if (!this.running) return Promise.resolve()
    return new Promise<void>((r) => this.idleResolvers.push(r))
  }
}

export const player = new Player()
