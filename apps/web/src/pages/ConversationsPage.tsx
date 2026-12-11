import { ChatWorkspace } from "../components/chat/ChatWorkspace";

/** /conversations：左栏会话列表 + 右侧空状态。 */
export function ConversationsPage() {
  return <ChatWorkspace threadId={null} />;
}
