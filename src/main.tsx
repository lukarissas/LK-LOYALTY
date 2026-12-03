import React from 'react'
import ReactDOM from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import { HashRouter } from 'react-router-dom'
import App from './app/App'
import ConnectedLoyalty from './app/ConnectedLoyalty'
import { ContactlessCardPage } from './app/ContactlessCard'
import { cardCodeFromFragment } from './app/cardCode'
import './styles/global.css'

const url = import.meta.env.VITE_LOYALTY_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_LOYALTY_SUPABASE_PUBLISHABLE_KEY?.trim()
const connected = import.meta.env.MODE === 'loyalty-connected'
const publicCard = connected ? cardCodeFromFragment(window.location.hash) : null
const client = connected && !publicCard && url && key?.startsWith('sb_publishable_') ? createClient(url, key) : null

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {publicCard ? <ContactlessCardPage code={publicCard} /> : connected ?
      client ? <ConnectedLoyalty client={client} environment={import.meta.env.VITE_LOYALTY_ENVIRONMENT || 'Pruebas'} /> : <main className="main"><p role="alert">Falta configurar el proyecto de LK LOYALTY.</p></main> :
      <HashRouter><App /></HashRouter>}
  </React.StrictMode>,
)
