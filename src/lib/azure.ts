import * as sdk from 'microsoft-cognitiveservices-speech-sdk'
import type { PronScore, WordScore } from './db'
import { concatPcm } from './audio'
import { type Settings, voiceFor } from './settings'

function speechConfig(s: Settings) {
  const cfg = sdk.SpeechConfig.fromSubscription(s.azureKey.trim(), s.azureRegion.trim())
  cfg.speechRecognitionLanguage = s.accent
  cfg.outputFormat = sdk.OutputFormat.Detailed
  return cfg
}

export interface TurnResult {
  text: string
  pron: PronScore | null
  pcm: Int16Array
  error?: string
}

interface RawWord {
  Word: string
  PronunciationAssessment?: { AccuracyScore?: number; ErrorType?: string }
  Phonemes?: { Phoneme: string; PronunciationAssessment?: { AccuracyScore?: number } }[]
}

interface Segment {
  text: string
  accuracy: number
  fluency: number
  prosody: number
  completeness?: number
  pron: number
  words: WordScore[]
}

function parseSegment(result: sdk.SpeechRecognitionResult): Segment | null {
  const raw = result.properties.getProperty(sdk.PropertyId.SpeechServiceResponse_JsonResult)
  if (!raw) return null
  try {
    const json = JSON.parse(raw)
    const best = json.NBest?.[0]
    if (!best) return null
    const pa = best.PronunciationAssessment ?? {}
    const words: WordScore[] = (best.Words ?? [])
      .filter((w: RawWord) => w.PronunciationAssessment?.ErrorType !== 'Insertion')
      .map((w: RawWord) => ({
        word: w.Word,
        accuracy: Math.round(w.PronunciationAssessment?.AccuracyScore ?? 0),
        errorType: w.PronunciationAssessment?.ErrorType ?? 'None',
        phonemes: (w.Phonemes ?? []).map((p) => ({
          phoneme: p.Phoneme,
          accuracy: Math.round(p.PronunciationAssessment?.AccuracyScore ?? 0),
        })),
      }))
    return {
      text: best.Display ?? json.DisplayText ?? result.text ?? '',
      accuracy: pa.AccuracyScore ?? 0,
      fluency: pa.FluencyScore ?? 0,
      prosody: pa.ProsodyScore ?? 0,
      completeness: pa.CompletenessScore,
      pron: pa.PronScore ?? 0,
      words,
    }
  } catch {
    return null
  }
}

function mergeSegments(segs: Segment[], scripted: boolean): PronScore | null {
  if (!segs.length) return null
  const weight = (s: Segment) => Math.max(1, s.words.length)
  const total = segs.reduce((a, s) => a + weight(s), 0)
  const avg = (f: (s: Segment) => number) => Math.round(segs.reduce((a, s) => a + f(s) * weight(s), 0) / total)
  return {
    accuracy: avg((s) => s.accuracy),
    fluency: avg((s) => s.fluency),
    prosody: avg((s) => s.prosody),
    completeness: scripted ? avg((s) => s.completeness ?? 0) : undefined,
    pron: avg((s) => s.pron),
    words: segs.flatMap((s) => s.words),
  }
}

/**
 * 1回の発言（長押し1回分）を認識・発音採点する。
 * 音声は話しながら逐次送るので、指を離した時点で認識はほぼ終わっている。
 */
export class RecognitionTurn {
  private push: sdk.PushAudioInputStream
  private recognizer: sdk.SpeechRecognizer
  private segments: Segment[] = []
  private chunks: Int16Array[] = []
  private started = false
  private error = ''
  private done: Promise<void>
  private resolveDone!: () => void
  private scripted: boolean

  constructor(s: Settings, referenceText = '') {
    this.scripted = !!referenceText
    const format = sdk.AudioStreamFormat.getWaveFormatPCM(16000, 16, 1)
    this.push = sdk.AudioInputStream.createPushStream(format)
    const cfg = speechConfig(s)
    // 長押し中の言いよどみで文が切れすぎないように少し長めにする
    cfg.setProperty(sdk.PropertyId.Speech_SegmentationSilenceTimeoutMs, '1200')
    this.recognizer = new sdk.SpeechRecognizer(cfg, sdk.AudioConfig.fromStreamInput(this.push))
    const pa = new sdk.PronunciationAssessmentConfig(
      referenceText,
      sdk.PronunciationAssessmentGradingSystem.HundredMark,
      sdk.PronunciationAssessmentGranularity.Phoneme,
      this.scripted,
    )
    // 抑揚の採点はアメリカ英語のみ対応
    pa.enableProsodyAssessment = s.accent === 'en-US'
    pa.phonemeAlphabet = 'IPA'
    pa.applyTo(this.recognizer)
    this.done = new Promise((r) => (this.resolveDone = r))
    this.recognizer.recognized = (_s, e) => {
      if (e.result.reason === sdk.ResultReason.RecognizedSpeech) {
        const seg = parseSegment(e.result)
        if (seg && seg.text.trim()) this.segments.push(seg)
      }
    }
    this.recognizer.canceled = (_s, e) => {
      if (e.reason === sdk.CancellationReason.Error) this.error = e.errorDetails || 'Azureの認識でエラーが発生しました'
      this.resolveDone()
    }
    this.recognizer.sessionStopped = () => this.resolveDone()
  }

  /** 押す前に接続だけ開いておく（押してからの待ち時間を減らす） */
  prewarm() {
    try {
      sdk.Connection.fromRecognizer(this.recognizer).openConnection()
    } catch {
      /* ignore */
    }
    return this
  }

  /** 言いそうな語句を伝えて聞き取りの精度を上げる（瞬間英作文の模範解答など） */
  setPhrases(phrases: string[]) {
    if (this.started || !phrases.length) return
    try {
      sdk.PhraseListGrammar.fromRecognizer(this.recognizer).addPhrases(phrases)
    } catch {
      /* ignore */
    }
  }

  start() {
    if (this.started) return
    this.started = true
    this.recognizer.startContinuousRecognitionAsync(
      () => {},
      (err) => {
        this.error = String(err)
        this.resolveDone()
      },
    )
  }

  write(pcm: Int16Array) {
    this.chunks.push(pcm)
    this.push.write(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer)
  }

  async finish(): Promise<TurnResult> {
    this.push.close()
    let timedOut = false
    const timeout = new Promise<void>((r) =>
      setTimeout(() => {
        timedOut = true
        r()
      }, 8000),
    )
    await Promise.race([this.done, timeout])
    await Promise.race([
      new Promise<void>((r) =>
        this.recognizer.stopContinuousRecognitionAsync(
          () => r(),
          () => r(),
        ),
      ),
      new Promise<void>((r) => setTimeout(r, 1500)),
    ])
    try {
      this.recognizer.close()
    } catch {
      /* ignore */
    }
    const text = this.segments.map((s) => s.text.trim()).join(' ').trim()
    return {
      text,
      pron: mergeSegments(this.segments, this.scripted),
      pcm: concatPcm(this.chunks),
      error: text ? undefined : this.error || (timedOut ? 'Azureから応答がありません（キー・リージョン・通信を確認してください）' : undefined),
    }
  }

  dispose() {
    try {
      this.push.close()
      this.recognizer.close()
    } catch {
      /* ignore */
    }
  }
}

/** 録音済みの音声をお手本の文で採点し直す（瞬間英作文で答えが模範解答と同じ文だったとき） */
export async function assessScripted(s: Settings, pcm: Int16Array, referenceText: string) {
  const turn = new RecognitionTurn(s, referenceText)
  turn.start()
  const step = 3200
  for (let i = 0; i < pcm.length; i += step) turn.write(pcm.slice(i, i + step))
  const r = await turn.finish()
  return r.pron
}

let synth: { key: string; synth: sdk.SpeechSynthesizer } | null = null

function getSynth(s: Settings) {
  const voice = voiceFor(s.accent)
  const key = `${s.azureKey}|${s.azureRegion}|${voice}`
  if (synth?.key === key) return synth.synth
  synth?.synth.close()
  const cfg = speechConfig(s)
  cfg.speechSynthesisVoiceName = voice
  cfg.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Raw24Khz16BitMonoPcm
  synth = { key, synth: new sdk.SpeechSynthesizer(cfg, null) }
  return synth.synth
}

/** 英文を読み上げ音声（24kHz PCM）にする */
export function synthesize(s: Settings, text: string): Promise<ArrayBuffer> {
  const sy = getSynth(s)
  return new Promise((resolve, reject) => {
    sy.speakTextAsync(
      text,
      (result) => {
        if (result.reason === sdk.ResultReason.SynthesizingAudioCompleted) resolve(result.audioData)
        else reject(new Error(result.errorDetails || '読み上げに失敗しました'))
      },
      (err) => reject(new Error(String(err))),
    )
  })
}

export async function testAzure(s: Settings) {
  const data = await synthesize(s, 'Hello! Your Azure key works.')
  return data.byteLength > 0
}
