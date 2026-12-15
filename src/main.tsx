import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { registerSW } from 'virtual:pwa-register'

// 新しい版が公開されたら自動で読み込み直す
registerSW({ immediate: true })

// キーと学習データがブラウザに消されにくいよう、保存の永続化を頼む
navigator.storage?.persist?.().catch(() => {})

createRoot(document.getElementById('root')!).render(<App />)
