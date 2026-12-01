import { Capacitor, registerPlugin } from '@capacitor/core'

type Theme = 'light' | 'dark'

const ThemeBars = registerPlugin<{ setTheme(options: { theme: Theme }): Promise<void> }>('ThemeBars')

export function syncStatusBar(theme: Theme) {
  if (Capacitor.getPlatform() !== 'android') return
  void ThemeBars.setTheme({ theme }).catch((error: unknown) => {
    console.warn('Unable to update Android status bar appearance', error)
  })
}
