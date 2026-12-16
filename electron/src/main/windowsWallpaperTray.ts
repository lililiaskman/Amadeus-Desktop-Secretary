import { Menu, Tray, nativeImage } from 'electron'
import fs from 'node:fs'
import type { WindowsWallpaperStatus } from './windowsWallpaper.js'

const labels: Record<WindowsWallpaperStatus, string> = {
  idle: 'Wallpaper inactive',
  preparing: 'Preparing wallpaper components…',
  mounting: 'Starting wallpaper…',
  active: 'Wallpaper active',
  restoring: 'Restoring your previous wallpaper…',
}

const chineseLabels: Record<WindowsWallpaperStatus, string> = {
  idle: '桌面场景未启用',
  preparing: '正在准备壁纸组件…',
  mounting: '正在启动桌面场景…',
  active: '桌面场景已启用',
  restoring: '正在恢复原壁纸…',
}

// Created only on Windows. This is also exercised from the packaged ASAR by
// the native tray smoke, without requiring Lively or a character package.
export class WindowsWallpaperTray {
  readonly hasIcon: boolean
  private tray: Tray
  private notice: ReturnType<typeof setTimeout> | null = null
  private open: () => void
  private quit: () => void

  constructor(iconPath: string, open: () => void, quit: () => void, private readonly restoreTheme: () => void,
    private readonly chinese = false) {
    const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()
    this.hasIcon = !icon.isEmpty()
    this.tray = new Tray(icon)
    this.open = open
    this.quit = quit
    this.tray.on('double-click', open)
    this.setStatus('idle')
  }

  setStatus(status: WindowsWallpaperStatus): void {
    if (this.notice) clearTimeout(this.notice)
    this.notice = null
    const label = (this.chinese ? chineseLabels : labels)[status]
    this.tray.setToolTip(`Amadeus — ${label}`)
    this.tray.setContextMenu(Menu.buildFromTemplate([
      { label, enabled: false },
      { type: 'separator' },
      { label: this.chinese ? '打开 Amadeus 主窗口' : 'Open Amadeus', click: this.open },
      { label: this.chinese ? '恢复内置主题（Ctrl+Shift+F12）' : 'Restore built-in theme (Ctrl+Shift+F12)', click: this.restoreTheme },
      { label: this.chinese ? '退出 Amadeus' : 'Quit Amadeus', enabled: status !== 'restoring', click: this.quit },
    ]))
    // Fast, ordinary starts/stops stay quiet. Slow setup and restoration remain
    // visible even while the main window is hidden. Do not kill the restorer.
    if (status === 'preparing' || status === 'restoring') {
      this.notice = setTimeout(() => {
        this.tray.displayBalloon({
          title: 'Amadeus',
          content: status === 'preparing'
            ? (this.chinese ? '正在准备壁纸组件。首次使用可能需要下载并安装 Lively Wallpaper。'
              : 'Preparing wallpaper components. First use may download and install Lively Wallpaper. Please wait.')
            : (this.chinese ? '正在恢复原壁纸，请等待 Amadeus 完成清理。'
              : 'Restoring your previous wallpaper. Amadeus is still cleaning up; please wait.'),
          respectQuietTime: true,
        })
      }, 3000)
      this.notice.unref()
    }
  }

  destroy(): void {
    if (this.notice) clearTimeout(this.notice)
    this.tray.destroy()
  }
}
