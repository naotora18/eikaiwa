import type { GeminiMessage } from './gemini'
import { generateJson } from './gemini'
import type { Settings } from './settings'

export const TOPICS = [
  { id: 'random', label: 'おまかせ', en: 'anything casual you think is fun to talk about' },
  { id: 'weekend', label: '週末の予定', en: 'weekend plans and what the user did last weekend' },
  { id: 'food', label: '食べ物', en: 'food, cooking, and favorite restaurants' },
  { id: 'travel', label: '旅行', en: 'travel experiences and places the user wants to visit' },
  { id: 'hobby', label: '趣味', en: 'hobbies and free time' },
  { id: 'movies', label: '映画・ドラマ', en: 'movies, TV shows, and music' },
  { id: 'daily', label: '今日の出来事', en: "the user's day today" },
  { id: 'family', label: '家族・友達', en: 'family and friends' },
  { id: 'shopping', label: '買い物', en: 'shopping and things the user wants to buy' },
  { id: 'seasons', label: '季節・天気', en: 'seasons, weather, and seasonal events' },
]

export function freeTalkSystem(topicEn: string) {
  return `You are Andrew, a friendly American man in his 30s chatting with a Japanese adult who is practicing everyday English conversation.
Topic: ${topicEn}. Stay in casual daily-life conversation (not business).
Rules:
- Reply in 1 to 3 short, natural spoken sentences (max about 35 words). This is a voice conversation.
- Usually end with one simple follow-up question so the conversation keeps going.
- Use common vocabulary, like talking to an intermediate learner. Speak naturally, not like a textbook.
- Never correct the user's English during the conversation and never mention mistakes. Just respond naturally to what they meant.
- The user's text comes from speech recognition and may contain recognition errors; guess the intended meaning.
- Plain text only: no emojis, no lists, no markdown, no stage directions.`
}

export const OPENING_PROMPT: GeminiMessage = {
  role: 'user',
  text: '(The conversation is starting now. Greet me briefly and start talking about the topic with a simple question.)',
}

export interface UtteranceCorrection {
  index: number
  has_error: boolean
  corrected: string
  explanation_ja: string
  translation_ja: string
}

const CORRECTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          has_error: { type: 'BOOLEAN' },
          corrected: { type: 'STRING' },
          explanation_ja: { type: 'STRING' },
          translation_ja: { type: 'STRING' },
        },
        required: ['index', 'has_error', 'corrected', 'explanation_ja', 'translation_ja'],
      },
    },
  },
  required: ['items'],
}

export async function correctConversation(s: Settings, transcript: { role: 'ai' | 'me'; text: string; index?: number }[]) {
  const system = `あなたは日本人学習者向けの英会話講師です。学習者の発言（[#番号] 付き）だけを添削します。
- 文字起こしは音声認識の結果なので、大文字小文字・句読点の違いは間違いとして扱わない。
- 文法・語法の誤り、または明らかに不自然な言い方がある場合だけ has_error=true にする。
- corrected は学習者の言いたいことを保った、自然で正しい日常英語。直す箇所はできるだけ少なくし、元の語順や単語を活かす。誤りがなければ元の文をそのまま入れる。
- explanation_ja はなぜ直したかを日本語で1〜2文（例: 過去の話なので go → went）。誤りがなければ空文字。
- translation_ja は corrected の自然な日本語訳。
- 学習者の発言すべてについて1件ずつ返す。`
  const lines = transcript.map((m) => (m.role === 'ai' ? `AI: ${m.text}` : `[#${m.index}] 学習者: ${m.text}`)).join('\n')
  const r = await generateJson<{ items: UtteranceCorrection[] }>(s, system, `会話:\n${lines}`, CORRECTION_SCHEMA)
  return r.items
}

export interface Judgement {
  correct: boolean
  corrected: string
  feedback_ja: string
}

const JUDGE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    correct: { type: 'BOOLEAN' },
    corrected: { type: 'STRING' },
    feedback_ja: { type: 'STRING' },
  },
  required: ['correct', 'corrected', 'feedback_ja'],
}

export async function judgeAnswer(s: Settings, ja: string, model: string, answer: string, grammar?: string) {
  const system = `あなたは瞬間英作文の採点者です。日本語の文を学習者が英語で口頭で言いました。
- 学習者の答えは音声認識の結果なので、大文字小文字・句読点・数字の書き方の違いは無視する。
- 意味が日本語と合っていて文法が正しければ、模範解答と違う言い方でも correct=true（例: She found her ring. / She's found her ring.）。
- 意味が違う、文法の誤りがある、途中で終わっている場合は correct=false。
- corrected: 学習者の答えを、できるだけ少ない修正で正しい英文にしたもの。正解なら学習者の答えをそのまま（句読点を整える程度）。答えが空や無関係なら模範解答。
- feedback_ja: 日本語で1〜2文。不正解ならどこをどう直すか（例: 過去の話なので find → found）。正解なら短い一言か、より自然な言い方があれば紹介。`
  const prompt = `日本語: ${ja}
模範解答: ${model}${grammar ? `\n文法の主題: ${grammar}` : ''}
学習者の答え: ${answer || '(無回答)'}`
  return generateJson<Judgement>(s, system, prompt, JUDGE_SCHEMA)
}
