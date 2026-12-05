import { Outlet } from 'react-router-dom'
import { CommandCentreProvider, useCommandCentre } from './context/CommandCentreContext'
import Sidebar from './components/layout/Sidebar'
import Header from './components/layout/Header'
import { useClock } from './hooks/useClock'
import styles from './App.module.css'

/* Provider root. Sits ABOVE the layout so routes that render outside the
   sidebar/header chrome — ArcCorePage at "/" — still share one
   CommandCentre state, and therefore one WebSocket, with the rest of the
   app. Nesting the provider inside the layout would give the landing
   screen its own second connection. */
export function AppRoot() {
  return (
    <CommandCentreProvider>
      <Outlet />
    </CommandCentreProvider>
  )
}

/* The chrome: sidebar + header + padded content region. */
export default function App() {
  const { state } = useCommandCentre()
  const clock = useClock()

  return (
    <div className={styles.layout}>
      <Sidebar />
      <div className={styles.main}>
        <Header clock={clock} gatewayStatus={state.gatewayStatus} />
        <div className={styles.content}>
          <Outlet />
        </div>
      </div>
    </div>
  )
}
