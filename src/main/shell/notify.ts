// Windows notifications, quiet hours and the break reminder.
import { Notification, powerMonitor } from 'electron'
import type { Settings } from '../../shared/types.ts'
import { testMode } from '../paths.ts'

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

/** Quiet hours may run over midnight; then the day they started on counts. */
export function isQuiet(hours: Settings['quietHours'], now: Date): boolean {
  if (!hours.on) return false
  const at = now.getHours() * 60 + now.getMinutes()
  const from = minutesOf(hours.from)
  const to = minutesOf(hours.to)
  const today = now.getDay()
  if (from <= to) return at >= from && at < to && hours.days.includes(today)
  return (at >= from && hours.days.includes(today)) || (at < to && hours.days.includes((today + 6) % 7))
}

export class Notifier {
  private readonly settings: () => Settings
  private readonly open: (sessionId: string) => void
  /** Kept so Windows does not drop the click handler of a shown message. */
  private readonly shown = new Set<Notification>()
  private worked = 0
  private readonly timer: NodeJS.Timeout
  readonly sent: { title: string; body: string }[] = []

  constructor(settings: () => Settings, open: (sessionId: string) => void) {
    this.settings = settings
    this.open = open
    this.timer = setInterval(() => this.minute(), 60_000)
  }

  show(message: { title: string; body: string; sessionId?: string; kind: 'finished' | 'needsMe' | 'other' }): void {
    const { notifications, quietHours } = this.settings()
    if (message.kind !== 'other' && !notifications[message.kind]) return
    if (isQuiet(quietHours, new Date()) || !Notification.isSupported()) return
    this.sent.push({ title: message.title, body: message.body })
    if (this.sent.length > 50) this.sent.shift()
    // Making one points the Start menu entry at this copy of the program, which a test must not do.
    if (testMode) return
    const note = new Notification({ title: message.title, body: message.body, silent: !notifications.sound })
    this.shown.add(note)
    note.on('click', () => {
      if (message.sessionId) this.open(message.sessionId)
      this.shown.delete(note)
    })
    note.on('close', () => this.shown.delete(note))
    note.show()
  }

  /** Counts minutes in which I used the PC; a pause of five minutes starts over. */
  private minute(): void {
    const { breakReminder } = this.settings()
    const away = powerMonitor.getSystemIdleTime()
    this.worked = away >= 300 ? 0 : this.worked + 1
    if (!breakReminder.on || this.worked < breakReminder.minutes) return
    this.worked = 0
    this.show({ title: 'Time for a break', body: `You have been at it for ${breakReminder.minutes} minutes.`, kind: 'other' })
  }

  close(): void {
    clearInterval(this.timer)
  }
}
