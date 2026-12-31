import '@fontsource-variable/source-serif-4/index.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/chat.css'
import './styles/panes.css'
import './styles/pages.css'
import { createRoot } from 'react-dom/client'
import { startImageDrag } from './chat/Composer.tsx'
import { startKeys } from './lib/keys.ts'
import { App } from './shell/App.tsx'
import { connect } from './state/app.ts'

const root = createRoot(document.getElementById('root')!)
connect().then(
  () => {
    startKeys()
    startImageDrag()
    root.render(<App />)
  },
  (error: Error) => root.render(<div className="empty"><b>MultiCode could not start</b><p>{error.message}</p></div>)
)
