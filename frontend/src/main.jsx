import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/lora'
import '@fontsource-variable/manrope'
import '@fontsource/jetbrains-mono/500.css'
import './styles.css'
import App from './App.jsx'

// Keeps the app on the phone so it opens with no signal (built app only;
// during development it would hide fresh changes)
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js')
  } else {
    // A worker left over from trying the built app would serve old files
    navigator.serviceWorker.getRegistrations().then((all) => all.forEach((reg) => reg.unregister()))
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
