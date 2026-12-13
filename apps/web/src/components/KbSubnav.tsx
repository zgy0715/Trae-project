/** 知识库分区导航：粘在顶栏下方，快速跳到视频/主题/问答/高级。 */
export function KbSubnav() {
  return (
    <nav className="kb-subnav" aria-label="知识库分区">
      <a href="#kb-videos">视频</a>
      <a href="#kb-concepts">主题</a>
      <a href="#kb-qa">问答</a>
      <a href="#kb-advanced">高级</a>
    </nav>
  );
}