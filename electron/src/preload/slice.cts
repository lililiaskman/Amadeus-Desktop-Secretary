/** Minimal CommonJS capability boundary for the sandboxed Slice surface. */

import { contextBridge, ipcRenderer } from 'electron'

type Presentation = { mode: string; stage: string; rightEdge?: number; started?: number; duration?: number }
type Zone = 'head' | 'glance' | 'shoulder' | 'greeting' | 'notes' | 'hand'

contextBridge.exposeInMainWorld('amadeus', {
  interactWithSecretary: (kind: 'chat' | 'work'): Promise<boolean> => ipcRenderer.invoke('desktop-secretary.popup', kind),
  reactToSecretary: (zone: Zone) => ipcRenderer.send('desktop-secretary.react', zone),
  onSecretaryReaction: (listener: (zone: Zone) => void) => {
    ipcRenderer.on('desktop-secretary.react', (_event, zone: Zone) => listener(zone))
  },
  getSecretaryPresentation: (): Promise<Presentation | null> => ipcRenderer.invoke('desktop-secretary.presentation'),
  showSecretaryAtCue: (started: number) => ipcRenderer.send('desktop-secretary.reveal', started),
  sendSecretaryCharacterBounds: (region: number[]) => ipcRenderer.send('desktop-secretary.character-bounds', region),
  onSecretaryPresentation: (listener: (layout: Presentation) => void) => {
    const handle = (_event: Electron.IpcRendererEvent, layout: Presentation) => listener(layout)
    ipcRenderer.on('desktop-secretary.presentation', handle)
  },
  focusMainWindow: (): Promise<boolean> => ipcRenderer.invoke('main-window.focus'),
  saveApplicationInteraction: (enabled: boolean): Promise<{ ok: boolean; revision?: number }> =>
    ipcRenderer.invoke('wallpaper-auip.setting', 'save', enabled),
  markApplicationInteractionApplied: (revision: number): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('wallpaper-auip.setting', 'applied', revision),
  toggleCompanionPanel: (workItemId: string): Promise<boolean> => ipcRenderer.invoke('companion.toggle', workItemId),
  getCompanionPanelState: (): Promise<boolean> => ipcRenderer.invoke('companion.state'),
  onCompanionPanelState: (callback: (open: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean) => callback(open)
    ipcRenderer.on('companion.state', listener)
    return () => ipcRenderer.removeListener('companion.state', listener)
  },
  setElectronSliceShape: (
    bounds: Array<{ x: number; y: number; width: number; height: number }>,
  ): Promise<boolean> => ipcRenderer.invoke('electron-slice.set-shape', bounds),
})
