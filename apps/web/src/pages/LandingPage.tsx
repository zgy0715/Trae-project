import { useEffect, useRef, useState } from "react";

import { ArrowIcon, CheckIcon, SearchIcon, SparkIcon } from "../components/icons";
import { Reveal } from "../components/Reveal";
import { AnchorLink, Link, navigate } from "../router";

const HERO_CARDS = [
  {
    title: "插件一键解析",
    body: "在 B 站视频页点一下，保存字幕并开始解析，结果直接回到面板里。",
    highlight: true,
  },
  {
    title: "证据可回跳",
    body: "每张卡片都绑着原字幕片段，点时间就回到原视频的那一刻。",
    highlight: false,
  },
  {
    title: "沉淀成知识库",
    body: "相关视频收进一个库，概念跨视频聚合，提问只在你的资料里回答。",
    highlight: false,
  },
];

const SHOWCASE = [
  {
    id: "extension",
    label: "浏览器插件",
    title: "在视频页就把结论看完",
    body: "识别当前视频与分 P，保存你可见的字幕（或你上传的 SRT / VTT），面板里直接给出速览、时间轴和卡片。没有字幕会明说，不会假装解析过。",
    points: ["只申请 B 站视频页权限", "不下载视频，不绕过任何平台限制"],
    cta: "进入控制台",
  },
  {
    id: "console",
    label: "Web 控制台",
    title: "把看过的视频变成能查的资料",
    body: "视频库、知识库、概念图谱和引用问答都在这里。卡片可以改、可以收藏、可以导出成 Markdown 或 JSON。",
    points: ["概念跨视频聚合", "检索不到证据时明确拒答"],
    cta: "进入控制台",
  },
  {
    id: "mobile",
    label: "手机网页",
    title: "手机上继续看同一份结果",
    body: "同一套 API、同一套页面，电脑上解析好的视频，手机上打开就能读速览、翻卡片、回到原视频。",
    points: ["不需要另装 App", "核心页面无横向溢出"],
    cta: "进入控制台",
  },
];

const SCENES = [
  { name: "课程", note: "一学期的课拆成可复习的要点" },
  { name: "访谈", note: "两小时长谈，快速找到关键观点" },
  { name: "播客", note: "逐段定位观点，谁说的、说到哪" },
  { name: "纪录片", note: "按章节回看，不用来回拖进度条" },
  { name: "发布会", note: "参数与结论逐条对上原话" },
  { name: "攻略", note: "步骤与坑点跳到演示那一刻" },
  { name: "会议录像", note: "决议与待办逐条可回溯" },
  { name: "游戏实况", note: "关键操作与结论按时间归档" },
];

const PRINCIPLES = [
  {
    title: "卡片必须绑字幕",
    body: "没有至少一段真实字幕片段的卡片，在生成阶段就被丢弃，不会出现在你面前。",
  },
  {
    title: "时间来自字幕",
    body: "章节与证据的起止时间取自字幕片段本身，不按字数估算，也不给没有时间的片段编造时间戳。",
  },
  {
    title: "没证据就拒答",
    body: "问答只在你的知识库范围内检索。找不到证据时明确说「资料不足」，并告诉你现有资料涉及哪些主题。",
  },
];

const DEPLOY = [
  {
    title: "单进程后端",
    body: "FastAPI 模块化单体加 SQLite，账号、视频、字幕、卡片、图谱、问答都在同一个库里。",
  },
  {
    title: "模型密钥只在服务端",
    body: "扩展只保存一次性配对得到的不透明令牌。字幕文本会发送给你在服务端配置的模型服务。",
  },
  {
    title: "只申请必要权限",
    body: "只声明 B 站视频页的 host 权限与 storage，不申请全站权限。",
  },
];

function useScrolled(threshold = 12): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setScrolled(window.scrollY > threshold);
    };
    const onScroll = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, [threshold]);
  return scrolled;
}

/** 示意视觉：只表达结构，不代表真实数据。 */
function ShowcaseVisual({ id }: { id: string }) {
  if (id === "extension") {
    return (
      <div className="mock" aria-label="插件面板示意">
        <div className="mock-bar">
          <span className="mock-dot" />
          <span>当前视频 · P2</span>
        </div>
        <div className="mock-body">
          <p className="mock-title">示例视频 · 45 分钟访谈</p>
          <div className="mock-track">
            <span style={{ left: "8%", width: "26%" }} />
            <span style={{ left: "40%", width: "22%" }} />
            <span style={{ left: "68%", width: "20%" }} />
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

  if (id === "console") {
    return (
      <div className="mock" aria-label="控制台示意">
        <div className="mock-bar">
          <span className="mock-dot" />
          <span>视频库</span>
        </div>
        <div className="mock-body">
          <div className="mock-list">
            <div className="mock-item">
              <span className="mock-item-title">示例访谈视频</span>
              <span className="mock-pill">已解析</span>
            </div>
            <div className="mock-item">
              <span className="mock-item-title">示例纪录片</span>
              <span className="mock-pill">已解析</span>
            </div>
            <div className="mock-item">
              <span className="mock-item-title">示例播客</span>
              <span className="mock-pill is-idle">待解析</span>
            </div>
          </div>
          <div className="mock-note">
            <span className="mono">05:00</span>
            <span>“我们前三个月只做一件事。”</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mock is-phone" aria-label="手机网页示意">
      <div className="mock-bar">
        <span className="mock-dot" />
        <span>速览</span>
      </div>
      <div className="mock-body">
        <p className="mock-title">示例视频的核心内容</p>
        <div className="mock-rows">
          <div className="mock-row is-on">
            <span className="mono">01</span>
            <span>先做能跑的最小版本</span>
          </div>
          <div className="mock-row">
            <span className="mono">02</span>
            <span>把访谈当成需求文档</span>
          </div>
        </div>
      </div>
    </div>
  );
}

interface LandingPageProps {
  authed: boolean;
}

export function LandingPage({ authed }: LandingPageProps) {
  const scrolled = useScrolled();
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const primaryTo = authed ? "/videos" : "/login";
  const current = SHOWCASE[tab] ?? SHOWCASE[0]!;

  const submitSearch = () => {
    const clean = query.trim();
    if (!clean) {
      navigate(primaryTo);
      return;
    }
    navigate(`/videos?q=${encodeURIComponent(clean)}`);
  };

  return (
    <div className="landing">
      <header className={`lnav${scrolled ? " is-scrolled" : ""}`}>
        <div className="lnav-inner">
          <Link to="/" className="brand" aria-label="KnowFlow">
            <span className="brand-mark" aria-hidden="true">
              K
            </span>
            <span className="brand-name">KnowFlow</span>
          </Link>
          <nav className="lnav-links" aria-label="页面导航">
            <AnchorLink to="#showcase">产品</AnchorLink>
            <AnchorLink to="#scenes">适用场景</AnchorLink>
            <AnchorLink to="#evidence">证据</AnchorLink>
            <AnchorLink to="#arch">部署</AnchorLink>
          </nav>
          <Link to={primaryTo} className="lnav-console">
            控制台
          </Link>
          <button type="button" className="btn btn-sm" onClick={() => navigate(primaryTo)}>
            {authed ? "进入控制台" : "登录 / 进入"}
          </button>
        </div>
      </header>

      <section className="hero">
        <div className="hero-grid" aria-hidden="true" />
        <div className="hero-glow" aria-hidden="true" />
        <div className="hero-inner">
          <h1 className="hero-title hero-in" style={{ animationDelay: "0ms" }}>
            不止看完，
            <br />
            <span className="hero-em">把视频变成能跳回去的知识</span>
          </h1>
          <p className="hero-lede hero-in" style={{ animationDelay: "80ms" }}>
            在 B 站视频页点一下，插件保存字幕并解析出速览、章节时间轴和要点卡片。
            每一条结论都绑着原视频的那一句话。
          </p>

          <form
            className="ask hero-in"
            style={{ animationDelay: "160ms" }}
            onSubmit={(event) => {
              event.preventDefault();
              submitSearch();
            }}
          >
            <SearchIcon />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="粘贴 BV 号或视频标题，找回你解析过的视频"
              aria-label="搜索已解析的视频"
            />
            <button type="submit" className="ask-send" aria-label="搜索">
              <ArrowIcon />
            </button>
          </form>

          <ul className="hero-cards">
            {HERO_CARDS.map((card, index) => (
              <li key={card.title}>
                <Reveal index={index}>
                  <span className="hero-card-icon" aria-hidden="true">
                    <SparkIcon />
                  </span>
                  <h2>{card.title}</h2>
                  <p>{card.body}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" id="showcase">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">从视频到知识，一站完成</h2>
            <p className="lede">插件负责采集与解析，控制台负责沉淀与提问，手机负责随时回看。</p>
          </Reveal>

          <div className="tabs" role="tablist" aria-label="产品形态">
            {SHOWCASE.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={index === tab}
                className={index === tab ? "is-active" : undefined}
                onClick={() => setTab(index)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="showcase" key={current.id}>
            <div className="showcase-copy">
              <h3>{current.title}</h3>
              <p>{current.body}</p>
              <ul>
                {current.points.map((point) => (
                  <li key={point}>
                    <CheckIcon />
                    {point}
                  </li>
                ))}
              </ul>
              <button type="button" className="btn" onClick={() => navigate(primaryTo)}>
                {current.cta}
                <ArrowIcon />
              </button>
            </div>
            <div className="showcase-visual">
              <ShowcaseVisual id={current.id} />
            </div>
          </div>
        </div>
      </section>

      <section className="section is-alt" id="scenes">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">什么视频都能拆</h2>
            <p className="lede">
              KnowFlow 不假设你在上课。只要有字幕，长视频就能变成可以检索、可以引用、可以回到原话的资料。
            </p>
          </Reveal>
          <ul className="wall">
            {SCENES.map((scene, index) => (
              <li key={scene.name}>
                <Reveal index={index % 4}>
                  <span className="wall-name">{scene.name}</span>
                  <span className="wall-note">{scene.note}</span>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" id="evidence">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">证据先于生成</h2>
            <p className="lede">这是我们唯一不打折的地方。</p>
          </Reveal>
          <ul className="trio">
            {PRINCIPLES.map((item, index) => (
              <li key={item.title}>
                <Reveal index={index}>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section is-alt" id="arch">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">本地跑，数据留在你自己的机器上</h2>
          </Reveal>
          <ul className="trio">
            {DEPLOY.map((item, index) => (
              <li key={item.title}>
                <Reveal index={index}>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="cta">
        <div className="section-inner">
          <div className="cta-card">
            <h2>把下一个想看的视频，存成能查的资料</h2>
            <p>登录后进入控制台，或者先在 B 站视频页用插件试一次。</p>
            <div className="cta-actions">
              <button type="button" className="btn btn-lg" onClick={() => navigate(primaryTo)}>
                {authed ? "进入控制台" : "登录并进入控制台"}
                <ArrowIcon />
              </button>
              <AnchorLink to="#showcase" className="btn btn-lg btn-ghost">
                了解如何使用
              </AnchorLink>
            </div>
          </div>
        </div>
      </section>

      <footer className="lfoot">
        <div className="section-inner lfoot-inner">
          <span className="brand">
            <span className="brand-mark" aria-hidden="true">
              K
            </span>
            <span className="brand-name">KnowFlow</span>
          </span>
          <p className="lfoot-note">本地部署 · SQLite 单一事实源 · 首版支持 B 站视频页</p>
        </div>
      </footer>
    </div>
  );
}
