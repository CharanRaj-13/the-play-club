import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App.jsx'

if (import.meta.env.PROD) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      window.__playClubPwaUpdateReady = true
      window.dispatchEvent(new Event('playclub:pwa-update-available'))
    },
  })
  window.addEventListener('playclub:pwa-apply-update', () => updateSW(true))
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
