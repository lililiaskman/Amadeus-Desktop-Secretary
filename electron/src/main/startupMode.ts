import { desktopCatalogFields } from '../shared/configCatalog.js'

export const DEFAULT_WINDOWS_STARTUP_MODE = String(desktopCatalogFields.AMADEUS_WINDOWS_STARTUP_MODE.default)

export function isWallpaperStartup(
  args: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
  platform: string = process.platform,
  savedMode?: string,
): boolean {
  if (platform === 'win32') {
    if (args.includes('--no-wallpaper') || environment.AMADEUS_WALLPAPER === '0') return false
    if (args.includes('--wallpaper') || environment.AMADEUS_WALLPAPER === '1') return true
    const fallback = environment.AMADEUS_WALLPAPER_HOST === 'native' ? 'wallpaper' : DEFAULT_WINDOWS_STARTUP_MODE
    const mode = environment.AMADEUS_WINDOWS_STARTUP_MODE ?? savedMode ?? fallback
    return mode === 'wallpaper'
  }
  return args.includes('--wallpaper') || environment.AMADEUS_WALLPAPER === '1'
}
