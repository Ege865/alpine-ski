import { createRoot } from 'react-dom/client'
import App from './App'
import './ui/styles.css'

createRoot(document.getElementById('root')!).render(
  // StrictMode is intentionally off: it double-invokes effects (two world-generation workers, GPU resources)
  <App />,
)
