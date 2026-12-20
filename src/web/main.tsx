import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { Personal } from './personal.tsx'

const Root = import.meta.env.VITE_PERSONAL_CLIENT ? Personal : App
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
