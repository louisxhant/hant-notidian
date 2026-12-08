import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AskTextHost } from './AskText'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import 'katex/dist/katex.min.css'
import './styles.css'

createRoot(document.getElementById('root')!).render(<><App /><AskTextHost /></>)
