import React from 'react'
import ReactDOM from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import { HashRouter } from 'react-router-dom'
import App from './app/App'
import ConnectedLoyalty from './app/ConnectedLoyalty'
import './styles/global.css'

const url = import.meta.env.VITE_LOYALTY_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_LOYALTY_SUPABASE_PUBLISHABLE_KEY?.trim()
const connected = import.meta.env.MODE === 'loyalty-connected'
const client = connected && url && key?.startsWith('sb_publishable_') ? createClient(url, key) : null

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {connected ?
      client ? <ConnectedLoyalty client={client} /> : <main className="main"><p role="alert">Falta configurar el proyecto de LK LOYALTY.</p></main> :
      <HashRouter><App /></HashRouter>}
  </React.StrictMode>,
)
