import { ChatWorkspace } from "../components/chat/ChatWorkspace";

interface ConversationPageProps {
  threadId: string;
}

/** /conversations/:id：同一套双栏工作区，深链保持可用。 */
export function ConversationPage({ threadId }: ConversationPageProps) {
  return <ChatWorkspace threadId={threadId} />;
}
