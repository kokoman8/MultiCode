import { join } from 'node:path'
import { app, Menu, nativeImage, Tray } from 'electron'
import type { AccountsState } from '../../shared/types.ts'

export interface TrayHost {
  show(): void
  newChat(): void
  switchAccount(number: number): void
  quit(): void
}

export class AppTray {
  private readonly tray: Tray
  private readonly host: TrayHost

  constructor(host: TrayHost) {
    this.host = host
    this.tray = new Tray(nativeImage.createFromPath(join(app.getAppPath(), 'build', 'tray.png')))
    this.tray.setToolTip('MultiCode')
    this.tray.on('click', () => host.show())
    this.update(undefined, 0)
  }

  update(accounts: AccountsState | undefined, waiting: number): void {
    // The accounts may answer after the app began to quit.
    if (this.tray.isDestroyed()) return
    this.tray.setToolTip(waiting ? `MultiCode · ${waiting} waiting for you` : 'MultiCode')
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open MultiCode', click: () => this.host.show() },
        { label: 'New chat', click: () => this.host.newChat() },
        ...(accounts?.accounts.length
          ? [
              { type: 'separator' as const },
              ...accounts.accounts.map((a) => ({
                label: [a.label, ...a.limits.slice(0, 2).map((l) => `${Math.round(l.pct)}%`)].join('  ·  '),
                type: 'radio' as const, checked: a.active, enabled: a.state !== 'expired', click: () => !a.active && this.host.switchAccount(a.number)
              }))
            ]
          : []),
        { type: 'separator' },
        { label: 'Quit', click: () => this.host.quit() }
      ])
    )
  }

  close(): void {
    this.tray.destroy()
  }
}
