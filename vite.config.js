import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron'
import renderer from 'vite-plugin-electron-renderer'
import { resolve } from 'path'
import { fileURLToPath } from 'url'

// ESM-compatible __dirname
const __dirname = fileURLToPath(new URL('.', import.meta.url))

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),

    // Bundle the Electron main process.
    // Entry paths must be ABSOLUTE so vite-plugin-electron finds them
    // regardless of the Vite `root` being set to src/renderer.
    electron([
      {
        entry: resolve(__dirname, 'src/main/main.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron', 'dbus-next', 'uiohook-napi', 'electron-updater'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/preload.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/settings.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/notifications.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron', 'dbus-next', 'uiohook-napi', 'electron-updater'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/autostart.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/mediaMonitor.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/trayHost.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron', 'dbus-next', 'uiohook-napi', 'electron-updater'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/updater.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron', 'electron-updater'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/displayGeometry.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/winMediaFullscreenHelper.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/appFocusHelpers.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/chatAttachmentHelpers.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/appLifecycleHelpers.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/companionsMeta.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/positionOwner.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/processLifecycle.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/linuxIntegration.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/logRateLimiter.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/typing/TypingProvider.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron/typing'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/typing/DevInputProvider.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron/typing'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/typing/SimulationProvider.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron/typing'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/typing/EisProvider.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron/typing'),
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/typing/UiohookProvider.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron/typing'),
            rollupOptions: {
              external: ['electron', 'uiohook-napi'],
            },
          },
        },
      },
      {
        entry: resolve(__dirname, 'src/main/typing/TypingDetector.js'),
        vite: {
          build: {
            outDir: resolve(__dirname, 'dist-electron/typing'),
            rollupOptions: {
              external: ['electron', 'uiohook-napi'],
            },
          },
        },
      },
    ]),

    // Allow renderer to use Node.js APIs through the contextBridge
    renderer(),
  ],

  // Vite root: where index.html lives
  root: resolve(__dirname, 'src/renderer'),

  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
  },

  server: {
    port: 5173,
  },
})
