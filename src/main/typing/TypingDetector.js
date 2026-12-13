'use strict'

const EisProvider = require('./EisProvider')
const DevInputProvider = require('./DevInputProvider')
const SimulationProvider = require('./SimulationProvider')

class TypingDetector {
  constructor(ipcSender, rawActivityHandler = null) {
    this.ipcSender = ipcSender
    this.rawActivityHandler = rawActivityHandler
    this.providers = [
      new EisProvider(),
      new DevInputProvider(),
      new SimulationProvider()
    ]
    if (process.platform === 'win32') {
      // Loaded lazily on Windows only so uiohook is never required on Linux.
      const UiohookProvider = require('./UiohookProvider')
      this._uiohookProvider = new UiohookProvider()
      this.providers.unshift(this._uiohookProvider)
    } else {
      this._uiohookProvider = null
    }
    this.activeProvider = null
    this.isEnabled = false // from settings
    this._paused = false
    this._lastSettings = null
    this._uiohookFailed = false
  }

  getCapabilityStatus() {
    if (process.platform !== 'win32') {
      return { available: true }
    }
    if (this._uiohookFailed) {
      return { available: false, reason: 'Global keyboard hook failed' }
    }
    return this._uiohookProvider
      ? this._uiohookProvider.checkAvailability()
      : { available: false, reason: 'Keyboard hook provider missing' }
  }

  _isSimulationAllowed(settings = this._lastSettings) {
    return Boolean(settings?.developerMode) || process.env.SCREEN_BUDDY_SIMULATE_TYPING === '1'
  }

  async getBestSupportedProvider() {
    for (const provider of this.providers) {
      if (await provider.isSupported()) {
        return provider
      }
    }
    return this.providers[this.providers.length - 1] // fallback to simulation
  }

  _computeShouldEnable(settings) {
    return Boolean(settings?.systemTypingDetection) && !this._paused
  }

  async setPaused(paused) {
    const nextPaused = Boolean(paused)
    if (this._paused === nextPaused) return
    this._paused = nextPaused
    if (this._lastSettings) {
      await this.updateSettings(this._lastSettings)
    }
  }

  async updateSettings(settings) {
    const prevSimAllowed = this._isSimulationAllowed()
    this._lastSettings = settings
    const shouldEnable = this._computeShouldEnable(settings)
    const simAllowedChanged = prevSimAllowed !== this._isSimulationAllowed()

    if (this.isEnabled !== shouldEnable) {
      this.isEnabled = shouldEnable

      if (this.isEnabled) {
        await this._startDetection()
      } else {
        await this._stopDetection()
      }
    } else if (this.isEnabled && simAllowedChanged) {
      await this._startDetection()
    }
  }

  async checkPermissionStatus() {
    if (process.platform === 'win32') {
      if (this._uiohookFailed) {
        return {
          supported: true,
          permitted: false,
          provider: 'uiohook',
          instructions: 'Global keyboard hook (uiohook-napi) failed to load; system typing detection is unavailable.'
        }
      }
      const avail = this._uiohookProvider
        ? this._uiohookProvider.checkAvailability()
        : { available: false, reason: 'Keyboard hook provider missing' }
      if (!avail.available) {
        return {
          supported: true,
          permitted: false,
          provider: 'uiohook',
          instructions: avail.reason || 'Global keyboard hook (uiohook-napi) failed to load.'
        }
      }
      return { supported: true, permitted: true, provider: 'uiohook' }
    }
    const provider = await this.getBestSupportedProvider()

    if (provider.id === 'simulation') {
      if (this._isSimulationAllowed()) {
        return { supported: true, permitted: true, provider: provider.id }
      }
      return {
        supported: true,
        permitted: false,
        provider: 'none',
        instructions: 'System typing detection requires read permission for /dev/input (sudo usermod -aG input $USER).'
      }
    }

    const hasPerm = await provider.hasPermission()
    if (hasPerm) {
      return { supported: true, permitted: true, provider: provider.id }
    }

    const request = await provider.requestPermission()
    return {
      supported: true,
      permitted: false,
      provider: provider.id,
      instructions: request.instructions
    }
  }

  async _startDetection() {
    await this._stopDetection()

    const provider = await this.getBestSupportedProvider()
    let chosenProvider = null

    if (provider.id === 'simulation') {
      if (this._isSimulationAllowed()) {
        chosenProvider = provider
      } else {
        console.log('[TypingDetector] No real typing provider supported; SimulationProvider disabled outside developer mode')
        this.activeProvider = null
        return
      }
    } else if (await provider.hasPermission()) {
      chosenProvider = provider
    } else if (this._isSimulationAllowed()) {
      chosenProvider = this.providers.find(p => p.id === 'simulation') || null
    } else {
      console.log(`[TypingDetector] Provider ${provider.name} lacks permission; SimulationProvider disabled outside developer mode`)
      this.activeProvider = null
      return
    }

    this.activeProvider = chosenProvider
    if (!this.activeProvider) return

    const handleActivity = (event) => {
      if (process.env.SCREEN_BUDDY_DEBUG === '1') {
        console.log('[TypingDetector] Activity event received from provider:', event)
      }
      if (this.ipcSender) {
        this.ipcSender('typing:activity', event)
      }
    }

    const handleRawActivity = (reason) => {
      if (this.rawActivityHandler) {
        this.rawActivityHandler(reason)
      }
    }

    try {
      console.log(`[TypingDetector] Starting with provider: ${this.activeProvider.name}`)
      await this.activeProvider.start(handleActivity, handleRawActivity)
    } catch (err) {
      if (this.activeProvider?.id === 'uiohook') {
        this._uiohookFailed = true
        if (this._isSimulationAllowed()) {
          console.warn(`[TypingDetector] uiohook-napi unavailable (${err.message}); falling back to SimulationProvider (developer mode)`)
          const sim = this.providers.find(p => p.id === 'simulation')
          if (sim) {
            this.activeProvider = sim
            try {
              await sim.start(handleActivity)
            } catch (simErr) {
              console.error(`[TypingDetector] Failed to start fallback SimulationProvider: ${simErr.message}`)
              this.activeProvider = null
            }
            return
          }
        }
        console.warn(`[TypingDetector] uiohook-napi unavailable (${err.message}); typing detection inactive`)
        this.activeProvider = null
        return
      }
      console.error(`[TypingDetector] Failed to start provider: ${err.message}`)
      this.activeProvider = null
    }
  }

  async _stopDetection() {
    if (this.activeProvider) {
      await this.activeProvider.stop()
      this.activeProvider = null
    }
  }

  /**
   * Public, idempotent dispose method.
   * Stops the active provider (killing any /dev/input child processes),
   * clears the active provider reference, and nulls the IPC sender so that
   * late-arriving events from the provider thread are silently dropped rather
   * than thrown as "Object has been destroyed" errors.
   */
  isUsingDevInput() {
    return this.activeProvider?.id === 'dev-input'
  }

  async stop() {
    this.ipcSender = null  // Drop sender first — prevents any in-flight callback from sending
    this.isEnabled = false
    await this._stopDetection()
  }
}

module.exports = TypingDetector
