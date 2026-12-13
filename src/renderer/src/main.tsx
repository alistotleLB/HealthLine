import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/app.css'
import { App } from './App'
import { apiMissing } from './api'
import { StartupError } from './screens/Placeholders'

// A release build without its link to the data (window.healthline) shows a plain error, never sample records.
const broken = !import.meta.env.DEV && apiMissing()

createRoot(document.getElementById('root')!).render(<StrictMode>{broken ? <StartupError /> : <App />}</StrictMode>)
