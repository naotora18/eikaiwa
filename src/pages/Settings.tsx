import { useRef, useState } from 'react'
import { TabPage } from '../components/ui'
import { player, unlockAudio } from '../lib/audio'
import { synthesize } from '../lib/azure'
import { exportAll, importAll } from '../lib/db'
import { listModels, streamChat } from '../lib/gemini'
import { type Settings as S, defaultSettings, loadSettings, saveSettings } from '../lib/settings'

const REGIONS = ['japaneast', 'japanwest', 'eastus', 'westus2', 'southeastasia', 'eastasia', 'westeurope']

export default function Settings() {
  const [s, setS] = useState<S>(loadSettings)
  const [msg, setMsg] = useState('')
  const [models, setModels] = useState<string[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  const update = (patch: Partial<S>) => {
    const next = { ...s, ...patch }
    setS(next)
    saveSettings(next)
  }

  const testAzure = async () => {
    setMsg('Azureを確認中…')
    try {
      await unlockAudio()
      player.stop()
      const audio = synthesize(s, 'Hi, this is Andrew. Your Azure key is working.')
      player.enqueue(audio)
      await audio
      setMsg('✓ Azure OK（男性の声が聞こえれば成功）')
    } catch (e) {
      setMsg('✗ Azure: ' + (e as Error).message)
    }
  }

  const testGemini = async () => {
    setMsg('Geminiを確認中…')
    try {
      const t0 = Date.now()
      const text = await streamChat(s, 'Reply in one short sentence.', [{ role: 'user', text: 'Say hello.' }], () => {})
      setMsg(`✓ Gemini OK（${((Date.now() - t0) / 1000).toFixed(1)}秒）: ${text}`)
      setModels(await listModels(s))
    } catch (e) {
      setMsg('✗ Gemini: ' + (e as Error).message)
    }
  }

  const exportData = async () => {
    const data = await exportAll()
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `eikaiwa-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const importData = async (f: File) => {
    if (!confirm('今のデータを消して、バックアップの内容に置き換えます。よろしいですか？')) return
    try {
      await importAll(JSON.parse(await f.text()))
      setMsg('✓ 読み込みました')
    } catch (e) {
      setMsg('✗ 読み込み失敗: ' + (e as Error).message)
    }
  }

  return (
    <TabPage>
      <h1 className="page-title">設定</h1>
      {msg && <p className={`banner ${msg.startsWith('✗') ? 'error' : msg.startsWith('✓') ? 'ok' : 'info'}`}>{msg}</p>}

      <section className="settings">
        <div className="group">
        <h2>Azure Speech（聞き取り・発音採点・読み上げ）</h2>
        <label>
          キー
          <input type="password" value={s.azureKey} onChange={(e) => update({ azureKey: e.target.value })} autoComplete="off" />
        </label>
        <label>
          リージョン
          <select value={s.azureRegion} onChange={(e) => update({ azureRegion: e.target.value })}>
            {REGIONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <button className="btn small" onClick={testAzure}>
          接続テスト
        </button>

        </div>
        <div className="group">
        <h2>Gemini（会話・添削）</h2>
        <label>
          APIキー
          <input type="password" value={s.geminiKey} onChange={(e) => update({ geminiKey: e.target.value })} autoComplete="off" />
        </label>
        <button className="btn small" onClick={testGemini}>
          接続テスト
        </button>
        <label>
          会話用モデル（速さ重視）
          <input list="models" value={s.chatModel} onChange={(e) => update({ chatModel: e.target.value })} />
        </label>
        <label>
          添削・判定用モデル
          <input list="models" value={s.judgeModel} onChange={(e) => update({ judgeModel: e.target.value })} />
        </label>
        <datalist id="models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <button className="link-btn" onClick={() => update({ chatModel: defaultSettings.chatModel, judgeModel: defaultSettings.judgeModel })}>
          モデルを初期値に戻す
        </button>

        </div>
        <div className="group">
        <h2>練習</h2>
        <label>
          英語の種類
          <select value={s.accent} onChange={(e) => update({ accent: e.target.value as S['accent'] })}>
            <option value="en-US">アメリカ英語（en-US）</option>
            <option value="en-GB">イギリス英語（en-GB）</option>
          </select>
        </label>
        <label>
          瞬間英作文の制限時間（秒）
          <input
            type="number"
            min={3}
            max={30}
            value={s.timeLimit}
            onChange={(e) => update({ timeLimit: Math.max(3, Math.min(30, Number(e.target.value) || 8)) })}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={s.autoPlayAnswer} onChange={(e) => update({ autoPlayAnswer: e.target.checked })} />
          答えた後に模範解答を自動で読み上げる
        </label>

        </div>
        <div className="group">
        <h2>バックアップ</h2>
        <p className="muted small">学習データはこの端末のブラウザ内にだけ保存されます。月に1回は書き出してください。</p>
        <div className="actions">
          <button className="btn small" onClick={exportData}>
            書き出す
          </button>
          <button className="btn small" onClick={() => fileRef.current?.click()}>
            読み込む
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          hidden
          onChange={(e) => e.target.files?.[0] && importData(e.target.files[0])}
        />
        </div>
        <p className="muted small">アプリの版: {new Date(__BUILD_TIME__).toLocaleString('ja-JP')}</p>
        <p className="muted small">キーはこの端末のブラウザ内（localStorage）にだけ保存され、AzureとGoogle以外には送られません。</p>
      </section>
    </TabPage>
  )
}
