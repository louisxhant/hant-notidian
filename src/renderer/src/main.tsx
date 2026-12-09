import { createRoot } from 'react-dom/client'
import { installWebApi } from './webapi'
import { App } from './App'
import { AskTextHost } from './AskText'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import 'katex/dist/katex.min.css'
import './styles.css'

// in a browser (web server) instead of the desktop app: talk to the server over HTTP
installWebApi()

createRoot(document.getElementById('root')!).render(<><App /><AskTextHost /></>)
