/** 落地页的界面示意：只表达结构，不代表真实数据。 */
function PanelMock() {
  return (
    <div className="mock" aria-label="插件面板示意">
      <div className="mock-bar">
        <span className="mock-dot" />
        <span>当前视频 · 第 2 P</span>
        <span className="mock-live">已解析</span>
      </div>
      <div className="mock-body">
        <p className="mock-title">四十五分钟访谈 · 产品从零到一</p>
        <div className="mock-track">
          <span style={{ left: "6%", width: "24%" }} />
          <span style={{ left: "36%", width: "20%" }} />
          <span style={{ left: "60%", width: "26%" }} />
        </div>
        <div className="mock-rows">
          <div className="mock-row is-on">
            <span className="mono">05:00</span>
            <span>先做能跑的最小版本</span>
          </div>
          <div className="mock-row">
            <span className="mono">18:00</span>
            <span>把访谈当成需求文档</span>
          </div>
          <div className="mock-row">
            <span className="mono">32:00</span>
            <span>慢就是快</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ConsoleMock() {
  return (
    <div className="mock" aria-label="控制台示意">
      <div className="mock-bar">
        <span className="mock-dot" />
        <span>知识库 · 计算机网络</span>
        <span className="mock-live">2 个视频</span>
      </div>
      <div className="mock-body">
        <div className="mock-stats">
          <span>
            <b>2</b>视频
          </span>
          <span>
            <b>8</b>卡片
          </span>
          <span>
            <b>11</b>概念
          </span>
        </div>
        <div className="mock-graph" aria-hidden="true">
          <span className="mg-center" />
          <span className="mg-node" style={{ left: "16%", top: "18%" }} />
          <span className="mg-node" style={{ left: "78%", top: "24%" }} />
          <span className="mg-node" style={{ left: "70%", top: "72%" }} />
          <span className="mg-node" style={{ left: "22%", top: "70%" }} />
        </div>
      </div>
    </div>
  );
}

function PhoneMock() {
  return (
    <div className="mock is-phone" aria-label="手机网页示意">
      <div className="mock-bar">
        <span className="mock-dot" />
        <span>速览</span>
      </div>
      <div className="mock-body">
        <p className="mock-title">这个视频在讲什么</p>
        <div className="mock-rows">
          <div className="mock-row is-on">
            <span className="mono">01</span>
            <span>先做能跑的最小版本</span>
          </div>
          <div className="mock-row">
            <span className="mono">02</span>
            <span>把访谈当成需求文档</span>
          </div>
          <div className="mock-row">
            <span className="mono">03</span>
            <span>慢就是快</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FormMock({ kind }: { kind: string }) {
  if (kind === "console") {
    return <ConsoleMock />;
  }
  if (kind === "phone") {
    return <PhoneMock />;
  }
  return <PanelMock />;
}
