import { useEffect, useRef, useState } from "react";

import { listKnowledgeBases, listVideos } from "../api";
import { ArrowIcon, CheckIcon, SparkIcon } from "../components/icons";
import { Reveal } from "../components/Reveal";
import { useCountUp } from "../lib/use-count-up";
import { AnchorLink, Link, navigate } from "../router";

const SCENES = [
  { name: "课程", note: "把一学期的课拆成可复习的要点" },
  { name: "访谈", note: "两小时长谈，快速找到关键观点" },
  { name: "播客", note: "逐段定位观点，谁说的、说到哪" },
  { name: "纪录片", note: "按章节回看，不用来回拖进度条" },
  { name: "发布会", note: "参数与结论逐条对上原话" },
  { name: "攻略", note: "步骤与坑点直接跳到演示那一刻" },
];

const STEPS = [
  {
    title: "在 B 站视频页点一下",
    body: "插件识别当前视频与分 P，保存你可见的字幕（或你上传的 SRT / VTT）。没有字幕时会明确告诉你，不会假装解析过。",
    hint: "浏览器扩展 · 仅申请 B 站视频页权限",
  },
  {
    title: "得到速览、时间轴与要点卡片",
    body: "解析在后台跑，进度可见、失败可重试。结果是一句话结论、章节时间轴和若干张要点卡片，每张卡片都带着原字幕片段。",
    hint: "异步任务 · 幂等 · 可重试",
  },
  {
    title: "沉淀进知识库，跨视频串起来",
    body: "把视频加入知识库，概念会跨视频聚合，图谱显示谁提到了什么。提问时只在你的库里检索，有证据才回答。",
    hint: "Web 控制台 · 手机同一套页面",
  },
];

const FEATURES = [
  {
    title: "速览",
    body: "一句话主旨、三到五条要点、几个关键词。列表页直接显示主旨，不用点进去才知道这视频讲了什么。",
  },
  {
    title: "章节时间轴",
    body: "起止时间来自字幕片段本身，不是按字数估算。点章节就跳到 B 站原视频的那一秒。",
  },
  {
    title: "证据卡片",
    body: "事实、概念、方法、坑点四类。卡片可以改标题、加备注、收藏或隐藏，证据始终保留。",
  },
  {
    title: "概念图谱",
    body: "按知识库聚合视频与概念，节点带证据数量。点节点直接看它背后的卡片与字幕。",
  },
  {
    title: "引用问答",
    body: "回答必须引用证据片段，并标出视频与时间。检索不到证据时直接拒答，而不是编一个像样的答案。",
  },
  {
    title: "导出",
    body: "视频解析结果可以导出为 Markdown 或 JSON，证据、时间戳与卡片一起带走。",
  },
];

const PILLARS = [
  {
    title: "卡片必须绑字幕",
    body: "没有至少一段真实字幕片段的卡片，在生成阶段就被丢弃，不会出现在你面前。",
  },
  {
    title: "时间来自字幕",
    body: "章节与证据的起止时间取自字幕片段本身，不按文字长度估算，也不给没有时间的片段编造时间戳。",
  },
  {
    title: "没证据就拒答",
    body: "问答只在你的知识库范围内检索。找不到证据时明确说「资料不足」，并告诉你现有资料涉及哪些主题。",
  },
];

const DEPLOY = [
  {
    title: "单进程后端",
    body: "FastAPI 模块化单体加 SQLite，账号、视频、字幕、卡片、图谱、问答都在同一个库里，没有额外基础设施。",
  },
  {
    title: "模型密钥只在服务端",
    body: "扩展只保存一次性配对得到的不透明令牌。字幕文本会发送给你在服务端配置的模型服务用于解析。",
  },
  {
    title: "只申请必要权限",
    body: "只声明 B 站视频页的 host 权限与 storage，不申请全站权限，也不下载视频或绕过任何平台限制。",
  },
];

const DEMO_POINTS = [
  {
    at: 12,
    title: "先做能跑的最小版本",
    quote: "我们前三个月只做一件事：让用户能三步之内看到结果。",
  },
  {
    at: 41,
    title: "把访谈当成需求文档",
    quote: "每次用户访谈我都录下来，之后逐句回看，比记笔记有用。",
  },
  {
    at: 73,
    title: "慢就是快",
    quote: "砍掉一半功能之后，留存反而上去了。",
  },
];

function clockOf(at: number): string {
  return `${String(Math.floor((at / 100) * 45)).padStart(2, "0")}:00`;
}

function LivePanel() {
  const [active, setActive] = useState(0);
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    if (pinned) {
      return;
    }
    const timer = window.setInterval(() => {
      setActive((value) => (value + 1) % DEMO_POINTS.length);
    }, 3600);
    return () => window.clearInterval(timer);
  }, [pinned]);

  const point = DEMO_POINTS[active] ?? DEMO_POINTS[0]!;

  return (
    <div className="live" aria-label="示意演示">
      <div className="live-head">
        <span className="live-flag">示意</span>
        <span className="live-title">示例视频 · 45 分钟访谈</span>
        <span className="spacer" />
        <span className="live-meta">3 条要点 · 每条可回跳</span>
      </div>

      <div className="live-track" aria-hidden="true">
        {DEMO_POINTS.map((item, index) => (
          <span
            key={item.at}
            className={`live-seg${index === active ? " is-active" : ""}`}
            style={{ left: `${item.at}%` }}
          />
        ))}
        <span className="live-playhead" style={{ left: `${point.at}%` }} />
      </div>

      <div className="live-body">
        <div className="live-points">
          {DEMO_POINTS.map((item, index) => (
            <button
              key={item.at}
              type="button"
              className={`live-point${index === active ? " is-active" : ""}`}
              onClick={() => {
                setPinned(true);
                setActive(index);
              }}
              onPointerEnter={() => {
                setPinned(true);
                setActive(index);
              }}
            >
              <span className="live-time mono">{clockOf(item.at)}</span>
              <span className="live-point-title">{item.title}</span>
            </button>
          ))}
        </div>

        <div className="live-quote" key={point.at}>
          <p className="live-quote-text">“{point.quote}”</p>
          <p className="live-quote-meta">来自原视频 {clockOf(point.at)} · 点这里跳回那一刻</p>
        </div>
      </div>
    </div>
  );
}

function Metric({ value, label }: { value: number; label: string }) {
  const display = useCountUp(value);
  return (
    <div className="strip-metric">
      <span className="strip-value num">{display.toLocaleString()}</span>
      <span className="strip-label">{label}</span>
    </div>
  );
}

/** 只在已登录时展示，数字全部来自当前账号的真实数据。 */
function StatsStrip() {
  const [stats, setStats] = useState<{
    videos: number;
    parsed: number;
    segments: number;
    kbs: number;
    cards: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listVideos({ limit: 100 }), listKnowledgeBases()])
      .then(([videos, kbs]) => {
        if (!active) {
          return;
        }
        setStats({
          videos: videos.items.length,
          parsed: videos.items.filter((video) => video.analysis_status === "succeeded").length,
          segments: videos.items.reduce((sum, video) => sum + video.segment_count, 0),
          kbs: kbs.items.length,
          cards: kbs.items.reduce((sum, kb) => sum + kb.card_count, 0),
        });
      })
      .catch(() => {
        // 未登录或接口不可用时不展示数字。
      });
    return () => {
      active = false;
    };
  }, []);

  if (!stats) {
    return null;
  }

  return (
    <div className="strip" role="group" aria-label="你的数据">
      <Metric value={stats.videos} label="已保存视频" />
      <Metric value={stats.parsed} label="已解析" />
      <Metric value={stats.segments} label="字幕片段" />
      <Metric value={stats.kbs} label="知识库" />
      <Metric value={stats.cards} label="要点卡片" />
    </div>
  );
}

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

function useStepProgress(): [React.RefObject<HTMLOListElement | null>, number] {
  const ref = useRef<HTMLOListElement | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const element = ref.current;
      if (!element) {
        return;
      }
      const rect = element.getBoundingClientRect();
      const viewport = window.innerHeight;
      const total = rect.height + viewport * 0.6;
      const done = viewport * 0.8 - rect.top;
      setProgress(Math.min(1, Math.max(0, done / total)));
    };
    const onScroll = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, []);

  return [ref, progress];
}

interface LandingPageProps {
  authed: boolean;
}

export function LandingPage({ authed }: LandingPageProps) {
  const scrolled = useScrolled();
  const [stepsRef, stepsProgress] = useStepProgress();
  const primaryTo = authed ? "/videos" : "/login";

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
            <AnchorLink to="#scenes">适用场景</AnchorLink>
            <AnchorLink to="#how">怎么用</AnchorLink>
            <AnchorLink to="#features">能力</AnchorLink>
            <AnchorLink to="#evidence">证据</AnchorLink>
            <AnchorLink to="#arch">部署</AnchorLink>
          </nav>
          <button
            type="button"
            className="btn btn-accent btn-sm"
            onClick={() => navigate(primaryTo)}
          >
            {authed ? "进入控制台" : "登录"}
            <ArrowIcon />
          </button>
        </div>
      </header>

      <section className="hero">
        <div className="hero-grid" aria-hidden="true" />
        <div className="hero-glow" aria-hidden="true" />

        <div className="hero-inner">
          <p className="hero-eyebrow hero-in" style={{ animationDelay: "0ms" }}>
            <SparkIcon />
            B 站视频插件 + Web 知识库
          </p>
          <h1 className="hero-title hero-in" style={{ animationDelay: "80ms" }}>
            任何视频，
            <br />
            <span className="hero-em">拆成能跳回去的知识</span>
          </h1>
          <p className="hero-lede hero-in" style={{ animationDelay: "160ms" }}>
            在 B 站视频页点一下，插件保存字幕并解析出速览、章节时间轴和要点卡片。每一条结论都绑着原视频的那一句话——点开，就回到那一刻。
          </p>
          <div className="hero-actions hero-in" style={{ animationDelay: "240ms" }}>
            <button
              type="button"
              className="btn btn-accent btn-lg"
              onClick={() => navigate(primaryTo)}
            >
              {authed ? "进入控制台" : "登录并进入控制台"}
              <ArrowIcon />
            </button>
            <AnchorLink to="#how" className="btn btn-lg btn-ghost">
              了解如何使用
            </AnchorLink>
          </div>

          {authed && (
            <div className="hero-in" style={{ animationDelay: "320ms" }}>
              <StatsStrip />
            </div>
          )}

          <div className="hero-in" style={{ animationDelay: authed ? "400ms" : "320ms" }}>
            <LivePanel />
          </div>

          <ul className="hero-facts hero-in" style={{ animationDelay: "480ms" }}>
            <li>
              <CheckIcon />
              课程、访谈、播客、纪录片都适用
            </li>
            <li>
              <CheckIcon />
              没有字幕就明说，不编结果
            </li>
            <li>
              <CheckIcon />
              手机和电脑同一套页面
            </li>
          </ul>
        </div>
      </section>

      <section className="section" id="scenes">
        <div className="section-inner">
          <Reveal>
            <p className="eyebrow">不只是学习视频</p>
            <h2 className="section-title">只要有字幕，就能拆成能查的资料</h2>
            <p className="lede">
              KnowFlow 不假设你在上课。它做的是一件事：把一段长视频变成可以检索、可以引用、可以回到原话的结构化资料。
            </p>
          </Reveal>
          <ul className="scenes">
            {SCENES.map((scene, index) => (
              <li key={scene.name}>
                <Reveal index={index}>
                  <span className="scene-name">{scene.name}</span>
                  <span className="scene-note">{scene.note}</span>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section is-alt" id="how">
        <div className="section-inner">
          <Reveal>
            <p className="eyebrow">三步</p>
            <h2 className="section-title">从视频页到知识库</h2>
          </Reveal>
          <ol className="steps" ref={stepsRef}>
            <span className="steps-rail" aria-hidden="true">
              <span
                className="steps-rail-fill"
                style={{ transform: `scaleY(${stepsProgress})` }}
              />
            </span>
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <Reveal index={index}>
                  <span className="step-index mono">0{index + 1}</span>
                  <div className="step-body">
                    <h3 className="step-title">{step.title}</h3>
                    <p>{step.body}</p>
                    <p className="step-hint">{step.hint}</p>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section" id="features">
        <div className="section-inner">
          <Reveal>
            <p className="eyebrow">能力</p>
            <h2 className="section-title">六个部件，一套证据链</h2>
            <p className="lede">从看到一条结论，到确认它确实出自原话，中间没有任何一步需要你猜。</p>
          </Reveal>
          <ul className="bento">
            {FEATURES.map((feature, index) => (
              <li key={feature.title} className={index === 0 ? "is-wide" : undefined}>
                <Reveal index={index}>
                  <span className="bento-index mono">0{index + 1}</span>
                  <h3>{feature.title}</h3>
                  <p>{feature.body}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section is-alt" id="evidence">
        <div className="section-inner">
          <Reveal>
            <p className="eyebrow">证据先于生成</p>
            <h2 className="section-title">这是我们唯一不打折的地方</h2>
          </Reveal>
          <ul className="pillars">
            {PILLARS.map((pillar, index) => (
              <li key={pillar.title}>
                <Reveal index={index}>
                  <h3>{pillar.title}</h3>
                  <p>{pillar.body}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" id="arch">
        <div className="section-inner">
          <Reveal>
            <p className="eyebrow">部署与数据</p>
            <h2 className="section-title">本地跑，数据留在你自己的机器上</h2>
          </Reveal>
          <ul className="pillars">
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
        <div className="section-inner cta-inner">
          <h2 className="cta-title">把下一个想看的视频，存成能查的资料</h2>
          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-accent btn-lg"
              onClick={() => navigate(primaryTo)}
            >
              {authed ? "进入控制台" : "登录并进入控制台"}
              <ArrowIcon />
            </button>
            <AnchorLink to="#how" className="btn btn-lg btn-ghost">
              了解如何使用
            </AnchorLink>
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
