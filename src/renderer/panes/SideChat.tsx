// A quick question that knows the chat and leaves no trace in it.
import { MessageCircleQuestion, RotateCcw } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { ChatBody } from '../chat/ChatView.tsx'
import { ChatContext } from '../chat/Markdown.tsx'
import { openSide } from '../lib/commands.ts'
import { loadChat, useChat, useMeta, useSideChats } from '../state/chats.ts'
import { Empty, IconButton, Loading } from '../ui/basics.tsx'

export function SideChatPane({ chatId }: { chatId: string }): ReactNode {
  const id = useSideChats((s) => s[chatId])
  const chat = useChat(id)
  const codex = useMeta(chatId)?.provider === 'codex'
  useEffect(() => {
    if (codex) return
    if (!id) void openSide(chatId)
    else if (!chat) void loadChat(id)
  }, [id, chatId, codex])
  if (codex) return <Empty icon={MessageCircleQuestion} title="Side chats are not available with ChatGPT">Claude would have to answer, and it does not know what was said here. Ask in the chat itself, or go on with Claude first.</Empty>
  return (
    <div className="pane-fill side-chat">
      <div className="pane-tools"><span className="muted">Knows this chat so far. Nothing here goes back into it.</span><span className="grow" /><IconButton icon={RotateCcw} size={14} label="Start over" onClick={() => void openSide(chatId, true)} /></div>
      {id && chat?.status === 'ok' ? <ChatContext value={id}><section data-chat={id} className="side-body"><ChatBody id={id} focused compact /></section></ChatContext> : <Loading label="Opening the side chat" />}
    </div>
  )
}
