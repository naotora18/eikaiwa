import { mic, player, unlockAudio } from './audio'
import { RecognitionTurn, type TurnResult, synthesize } from './azure'
import type { Settings } from './settings'

/** 長押し1回分の録音をまとめて扱う。次の録音用の接続を先に開いておく */
export class Recorder {
  private next: RecognitionTurn | null = null
  private current: RecognitionTurn | null = null
  private settings: Settings

  constructor(settings: Settings) {
    this.settings = settings
  }

  async open() {
    await unlockAudio()
    await mic.open()
    this.prepare()
  }

  prepare() {
    if (!this.next) this.next = new RecognitionTurn(this.settings).prewarm()
  }

  begin(phrases: string[] = []) {
    this.prepare()
    this.current = this.next
    this.next = null
    this.current!.setPhrases(phrases)
    this.current!.start()
    const turn = this.current!
    mic.listen((pcm) => turn.write(pcm))
  }

  get recording() {
    return !!this.current
  }

  async end(): Promise<TurnResult> {
    mic.unlisten()
    const turn = this.current
    this.current = null
    if (!turn) return { text: '', pron: null, pcm: new Int16Array(0) }
    // 次の発言用の接続を並行して開いておく
    setTimeout(() => this.prepare(), 0)
    return turn.finish()
  }

  close() {
    mic.close()
    this.next?.dispose()
    this.current?.dispose()
    this.next = null
    this.current = null
  }
}

/** お手本の音声を再生する */
export async function speak(s: Settings, text: string) {
  await unlockAudio()
  player.stop()
  player.enqueue(synthesize(s, text))
}
