// Keeps a mistake in one part of the window from taking the rest with it.
import { CircleAlert } from 'lucide-react'
import { Component, type ReactNode } from 'react'
import { Bar } from '../shell/Bar.tsx'
import { Button, Empty } from './basics.tsx'

interface Props {
  children: ReactNode
  name: string
  /** What stands in its place: a whole screen with a title bar, a pane, one line, or nothing. */
  as?: 'screen' | 'pane' | 'line' | 'nothing'
  /** Puts away what failed, so the next one starts clean. */
  onError?: () => void
}

export class Safe extends Component<Props, { error?: Error | undefined }> {
  override state: { error?: Error | undefined } = {}
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }
  override componentDidCatch(error: Error): void {
    console.error(`${this.props.name} failed: ${error.stack ?? error.message}`)
    this.props.onError?.()
    if (this.props.as === 'nothing') setTimeout(this.again, 0)
  }
  private readonly again = (): void => this.setState({ error: undefined })
  override render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    const { as = 'screen', name } = this.props
    if (as === 'nothing') return null
    if (as === 'line') return <div className="notice-row error"><CircleAlert size={15} /><div>{name} could not be shown<div className="muted">{error.message}</div></div><Button size="small" onClick={this.again}>Try again</Button></div>
    const card = <Empty icon={CircleAlert} title="This part of the window stopped working" action={<Button onClick={this.again}>Show it again</Button>}>{error.message}</Empty>
    return as === 'pane' ? card : <div className="safe"><Bar first last><span className="grow drag" /></Bar>{card}</div>
  }
}
