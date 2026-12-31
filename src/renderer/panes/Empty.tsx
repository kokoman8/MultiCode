// A new side panel first asks what to show.
import type { ReactNode } from 'react'
import { Keys } from '../ui/basics.tsx'
import { KINDS, openKind, OPENABLE } from './kinds.tsx'
import { useChat } from '../state/chats.ts'

export function EmptyPane({ chatId }: { chatId: string }): ReactNode {
  const plan = useChat(chatId)?.state.plan !== undefined
  return (
    <div className="pane-list">
      {OPENABLE.filter((k) => k !== 'plan' || plan).map((kind) => {
        const { icon: Icon, name, keys } = KINDS[kind]
        return <button key={kind} type="button" onClick={() => openKind(chatId, kind)}><Icon size={17} strokeWidth={1.8} /><span>{name}</span>{keys && <Keys keys={keys} />}</button>
      })}
    </div>
  )
}
