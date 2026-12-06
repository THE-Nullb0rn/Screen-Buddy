import React, { useState, useEffect } from 'react'
import SettingsModal from './components/settings/SettingsModal'
import './styles/theme.css'

export default function SettingsApp() {
  const [settings, setSettings] = useState(null)
  const [appInfo, setAppInfo] = useState(null)
  const [settingsPath, setSettingsPath] = useState('')
  const [initialUpdateState, setInitialUpdateState] = useState(null)

  useEffect(() => {
    Promise.all([
      window.api.getSettings(),
      window.api.getAppInfo?.().catch(() => null),
      window.api.getSettingsPath?.().catch(() => ''),
      window.api.updates?.getState?.().catch(() => null),
    ]).then(([s, info, sPath, uState]) => {
      if (info) setAppInfo(info)
      if (typeof sPath === 'string') setSettingsPath(sPath)
      if (uState) setInitialUpdateState(uState)
      setSettings(s)
    })
    const off = window.api.on('settings:updated', setSettings)
    return off
  }, [])

  const handleClose = () => {
    window.close()
  }

  if (!settings) return null

  return (
    <div style={{ width: '100vw', height: '100vh', maxHeight: '100vh', overflow: 'clip' }}>
      <SettingsModal
        settings={settings}
        appInfo={appInfo}
        settingsPath={settingsPath}
        initialUpdateState={initialUpdateState}
        onClose={handleClose}
      />
    </div>
  )
}
