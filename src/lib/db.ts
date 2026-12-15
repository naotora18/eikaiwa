import Dexie, { type EntityTable } from 'dexie'

export interface PhonemeScore {
  phoneme: string
  accuracy: number
}

export interface WordScore {
  word: string
  accuracy: number
  errorType: string
  phonemes: PhonemeScore[]
}

export interface PronScore {
  accuracy: number
  fluency: number
  prosody: number
  completeness?: number
  pron: number
  words: WordScore[]
}

export type Mode = 'freetalk' | 'instant' | 'review'

export interface ChatMessage {
  role: 'ai' | 'me'
  text: string
  utteranceId?: number
}

export interface Session {
  id?: number
  mode: Mode
  startedAt: number
  endedAt?: number
  level?: number
  topic?: string
  // フリートーク: 会話全文
  messages?: ChatMessage[]
  // 添削の状態
  status: 'pending' | 'done' | 'error'
  // 全体スコア
  correctCount?: number
  total?: number
  avgAccuracy?: number
  avgFluency?: number
  avgProsody?: number
  grammarErrors?: number
}

export interface Utterance {
  id?: number
  sessionId: number
  order: number
  // 瞬間英作文・復習の問題
  ja?: string
  answer?: string
  questionId?: string
  reviewItemId?: number
  timedOut?: boolean
  // 自分の発言
  transcript: string
  // 添削
  corrected?: string
  hasError?: boolean
  correct?: boolean
  explanation?: string
  translationJa?: string
  pron?: PronScore
  removedFromReview?: boolean
}

export interface ReviewItem {
  id?: number
  key: string
  ja: string
  answer: string
  source: 'freetalk' | 'instant'
  stage: number
  nextDue: number
  createdAt: number
  utteranceId?: number
}

export interface Progress {
  level: number
  best: number
  attempts: number
}

export const db = new Dexie('eikaiwa') as Dexie & {
  sessions: EntityTable<Session, 'id'>
  utterances: EntityTable<Utterance, 'id'>
  reviewItems: EntityTable<ReviewItem, 'id'>
  progress: EntityTable<Progress, 'level'>
}

db.version(1).stores({
  sessions: '++id, mode, startedAt',
  utterances: '++id, sessionId',
  reviewItems: '++id, &key, nextDue',
  progress: 'level',
})

export const DAY = 24 * 60 * 60 * 1000
export const REVIEW_INTERVALS = [1, 3, 7, 14, 30]

export async function addReviewItem(item: Omit<ReviewItem, 'id' | 'stage' | 'nextDue' | 'createdAt'>) {
  const now = Date.now()
  const existing = await db.reviewItems.where('key').equals(item.key).first()
  if (existing) {
    await db.reviewItems.update(existing.id!, { stage: 0, nextDue: now + DAY, ja: item.ja, answer: item.answer })
    return existing.id!
  }
  return db.reviewItems.add({ ...item, stage: 0, nextDue: now + DAY, createdAt: now })
}

export async function gradeReviewItem(id: number, correct: boolean) {
  const item = await db.reviewItems.get(id)
  if (!item) return
  const now = Date.now()
  if (!correct) {
    await db.reviewItems.update(id, { stage: 0, nextDue: now + DAY })
    return
  }
  if (item.stage >= REVIEW_INTERVALS.length - 1) {
    // 30日後の出題でも正解 → 習得済み
    await db.reviewItems.delete(id)
    return
  }
  const stage = item.stage + 1
  await db.reviewItems.update(id, { stage, nextDue: now + REVIEW_INTERVALS[stage] * DAY })
}

export function endOfToday() {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

export async function exportAll() {
  return {
    app: 'eikaiwa',
    version: 1,
    exportedAt: new Date().toISOString(),
    sessions: await db.sessions.toArray(),
    utterances: await db.utterances.toArray(),
    reviewItems: await db.reviewItems.toArray(),
    progress: await db.progress.toArray(),
  }
}

export async function importAll(data: Awaited<ReturnType<typeof exportAll>>) {
  if (data?.app !== 'eikaiwa') throw new Error('このアプリのバックアップファイルではありません')
  await db.transaction('rw', [db.sessions, db.utterances, db.reviewItems, db.progress], async () => {
    await Promise.all([db.sessions.clear(), db.utterances.clear(), db.reviewItems.clear(), db.progress.clear()])
    await db.sessions.bulkAdd(data.sessions)
    await db.utterances.bulkAdd(data.utterances)
    await db.reviewItems.bulkAdd(data.reviewItems)
    await db.progress.bulkAdd(data.progress)
  })
}
