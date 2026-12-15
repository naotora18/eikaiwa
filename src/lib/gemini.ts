import type { Settings } from './settings'

const BASE = 'https://generativelanguage.googleapis.com/v1beta'

export interface GeminiMessage {
  role: 'user' | 'model'
  text: string
}

// モデルによって「考える時間」を切る指定方法が違うので、通る指定を覚えておく
const THINKING_OPTIONS: (Record<string, unknown> | null)[] = [
  { thinkingBudget: 0 },
  { thinkingLevel: 'minimal' },
  { thinkingLevel: 'low' },
  null,
]
const CACHE_KEY = 'eikaiwa.thinking'
const thinkingCache = new Map<string, number>(Object.entries(JSON.parse(localStorage.getItem(CACHE_KEY) || '{}')))

function body(system: string, messages: GeminiMessage[], extra: Record<string, unknown>, thinking: Record<string, unknown> | null) {
  const generationConfig: Record<string, unknown> = { ...extra }
  if (thinking) generationConfig.thinkingConfig = thinking
  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
    generationConfig,
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 混雑（503など）のときは少し待って再試行し、それでもだめなら別のモデルに切り替える */
async function call(
  s: Settings,
  model: string,
  method: string,
  system: string,
  messages: GeminiMessage[],
  extra: Record<string, unknown>,
  signal?: AbortSignal,
  timeoutMs = 15000,
) {
  const models = [...new Set([model, s.chatModel, s.judgeModel, 'gemini-flash-latest', 'gemini-flash-lite-latest'])]
  let lastErr: Error | null = null
  for (const m of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await callModel(s, m, method, system, messages, extra, signal, timeoutMs)
      } catch (e) {
        const err = e as Error & { status?: number }
        if (signal?.aborted) throw err
        lastErr = err
        const busy = err.status === 503 || err.status === 500 || err.status === 502 || err.status === 504 || err.status === 429
        if (!busy && err.status !== 404) throw err
        // 見つからない・時間切れは同じモデルで待ち直さず、すぐ次のモデルへ
        if (err.status === 404 || /時間切れ/.test(err.message)) break
        if (attempt === 0) await sleep(500)
      }
    }
  }
  throw lastErr ?? new Error('Geminiに接続できませんでした')
}

async function callModel(
  s: Settings,
  model: string,
  method: string,
  system: string,
  messages: GeminiMessage[],
  extra: Record<string, unknown>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
) {
  const start = thinkingCache.get(model) ?? 0
  let lastErr = ''
  for (let i = start; i < THINKING_OPTIONS.length; i++) {
    // 返事が来ないまま止まらないよう、時間切れを設ける
    const ctrl = new AbortController()
    const onAbort = () => ctrl.abort()
    signal?.addEventListener('abort', onAbort)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, timeoutMs)
    let res: Response
    try {
      res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': s.geminiKey.trim() },
        body: body(system, messages, extra, THINKING_OPTIONS[i]),
        signal: ctrl.signal,
      })
    } catch (e) {
      if (timedOut) throw Object.assign(new Error('Geminiから返事がありません（時間切れ）'), { status: 504 })
      throw e
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (res.ok) {
      if (thinkingCache.get(model) !== i) {
        thinkingCache.set(model, i)
        localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(thinkingCache)))
      }
      return res
    }
    lastErr = await res.text()
    // キー以外の 400 は「考える時間」の指定が合わないことが多いので、別の指定で再試行する
    if (res.status === 400 && !/API.?key/i.test(lastErr)) continue
    throw Object.assign(new Error(geminiError(res.status, lastErr)), { status: res.status })
  }
  throw Object.assign(new Error(geminiError(400, lastErr)), { status: 400 })
}

function geminiError(status: number, text: string) {
  let msg = text
  try {
    msg = JSON.parse(text).error?.message ?? text
  } catch {
    /* plain text */
  }
  if (status === 400 && /API key/i.test(msg)) return 'GeminiのAPIキーが正しくありません（設定画面で確認してください）'
  if (status === 403) return 'GeminiのAPIキーが使えません（権限エラー）: ' + msg
  if (status === 404) return 'Geminiのモデル名が見つかりません。設定画面の「モデル一覧」から選び直してください: ' + msg
  if (status === 429) return 'Geminiの利用上限に達しました。少し待ってから試してください'
  if (status === 503) return 'Geminiが混み合っています。少し待ってからもう一度試してください'
  return `Gemini エラー (${status}): ${msg}`
}

/** ストリーミングで返事を受け取り、文ができるたびに onSentence を呼ぶ */
export async function streamChat(
  s: Settings,
  system: string,
  messages: GeminiMessage[],
  onSentence: (sentence: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const res = await call(
    s,
    s.chatModel,
    'streamGenerateContent?alt=sse',
    system,
    messages,
    { temperature: 0.9, maxOutputTokens: 200 },
    signal,
    10000,
  )
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let full = ''
  let pending = ''
  const flush = (final: boolean) => {
    // 文末（. ! ?）で区切って読み上げに回す
    const re = /^(.*?[.!?]+["')\]]?)(\s+|$)/s
    for (;;) {
      const m = pending.match(re)
      if (!m || (!final && m[2] === '' && m[0].length === pending.length)) break
      const sentence = m[1].trim()
      pending = pending.slice(m[0].length)
      if (sentence) onSentence(sentence)
    }
    if (final && pending.trim()) {
      onSentence(pending.trim())
      pending = ''
    }
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line.startsWith('data:')) continue
      try {
        const json = JSON.parse(line.slice(5))
        const parts = json.candidates?.[0]?.content?.parts ?? []
        for (const p of parts) {
          if (p.thought || typeof p.text !== 'string') continue
          full += p.text
          pending += p.text
        }
        flush(false)
      } catch {
        /* partial line */
      }
    }
  }
  flush(true)
  return full.trim()
}

/** SSEの返事から本文のテキストだけを取り出す */
async function readSse(res: Response, onText: (t: string) => void) {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  const handle = (line: string) => {
    line = line.trim()
    if (!line.startsWith('data:')) return
    try {
      const json = JSON.parse(line.slice(5))
      for (const p of json.candidates?.[0]?.content?.parts ?? []) {
        if (!p.thought && typeof p.text === 'string') onText(p.text)
      }
    } catch {
      /* partial line */
    }
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n')) >= 0) {
      handle(buf.slice(0, idx))
      buf = buf.slice(idx + 1)
    }
  }
  if (buf) handle(buf)
}

function withDeadline<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout()
        reject(new Error('Geminiから返事がありません（時間切れ）'))
      }, ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** JSONで答えを受け取る（添削・判定用）。会話と同じストリーミング方式で受け取り、全体に時間制限をかける */
export async function generateJson<T>(
  s: Settings,
  system: string,
  prompt: string,
  schema: object,
  model = s.judgeModel,
  timeoutMs = 45000,
): Promise<T> {
  const attempt = async (useSchema: boolean, m: string) => {
    const ctrl = new AbortController()
    return withDeadline(
      (async () => {
        const res = await call(
          s,
          m,
          'streamGenerateContent?alt=sse',
          system,
          [{ role: 'user', text: useSchema ? prompt : `${prompt}\n\n次のJSONスキーマに合うJSONだけを出力してください: ${JSON.stringify(schema)}` }],
          useSchema
            ? { temperature: 0.2, responseMimeType: 'application/json', responseSchema: schema }
            : { temperature: 0.2, responseMimeType: 'application/json' },
          ctrl.signal,
          timeoutMs,
        )
        let text = ''
        await readSse(res, (t) => (text += t))
        text = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '')
        if (!text) throw new Error('Geminiから空の返事が返りました')
        return JSON.parse(text) as T
      })(),
      timeoutMs,
      () => ctrl.abort(),
    )
  }
  try {
    return await attempt(true, model)
  } catch (e) {
    // スキーマ指定が合わない・時間切れ・壊れたJSONのときは、指定を外して別モデルで1回だけやり直す
    const other = model === s.chatModel ? s.judgeModel : s.chatModel
    try {
      return await attempt(false, other)
    } catch {
      throw e
    }
  }
}

export async function listModels(s: Settings): Promise<string[]> {
  const res = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': s.geminiKey.trim() } })
  if (!res.ok) throw new Error(geminiError(res.status, await res.text()))
  const json = await res.json()
  return (json.models ?? [])
    .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m: { name: string }) => m.name.replace(/^models\//, ''))
    .filter((n: string) => n.includes('gemini'))
}
