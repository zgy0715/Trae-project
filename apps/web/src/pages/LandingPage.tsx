import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock3, ShieldCheck, Sparkles } from "lucide-react";

import { FlowMark } from "../components/Brand";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { ArrowIcon, CheckIcon, SearchIcon } from "../components/icons";
import { Reveal } from "../components/Reveal";
import { AnchorLink, Link, navigate } from "../router";
import { CAPABILITIES, DEPLOY, FORMS, NAV_LINKS, RULES, SCENES, STEPS } from "./landing-content";

const LOG_LINES = [
  "读取字幕 214 段",
  "生成速览：一句话结论",
  "切分章节 6 节",
  "生成要点卡片 9 张",
  "校验证据引用",
];

const DEMO_CHAPTERS = [
  { at: 8, width: 26, time: "05:00", title: "先做能跑的最小版本" },
  { at: 38, width: 22, time: "18:00", title: "把访谈当成需求文档" },
  { at: 64, width: 24, time: "32:00", title: "慢就是快" },
];

/** 示意：只表达结构，不代表真实数据。自动播放的是章节回放，悬停或聚焦时暂停。 */
function StagePreview() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const current = DEMO_CHAPTERS[active] ?? DEMO_CHAPTERS[0]!;
  const pct = Math.round(((step + 1) / LOG_LINES.length) * 100);

  useEffect(() => {
    if (paused) {
      return;
    }
    const timer = window.setInterval(() => {
      setStep((value) => (value + 1) % LOG_LINES.length);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [paused]);

  useEffect(() => {
    if (paused) {
      return;
    }
    const timer = window.setInterval(() => {
      setActive((value) => (value + 1) % DEMO_CHAPTERS.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [paused]);

  return (
    <div
      className="stage-preview"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div className="stage-head">
        <span className="stage-title">示例视频 · 45 分钟访谈</span>
        <span className="stage-note">示意</span>
      </div>

      <div className="stage-track" role="tablist" aria-label="章节">
        <span
          className="stage-playhead"
          style={{ left: `${current.at + current.width / 2}%` }}
          aria-hidden="true"
        />
        {DEMO_CHAPTERS.map((chapter, index) => (
          <button
            key={chapter.time}
            type="button"
            role="tab"
            aria-selected={index === active}
            className={`stage-seg${index === active ? " is-active" : ""}`}
            style={{ left: `${chapter.at}%`, width: `${chapter.width}%` }}
            onClick={() => setActive(index)}
          >
            <span className="num">{chapter.time}</span>
          </button>
        ))}
      </div>

      <div className="stage-card" key={current.time}>
        <p className="stage-card-title">{current.title}</p>
        <p className="stage-card-quote">
          “我们前三个月只做一件事：让用户能三步之内看到结果。”
        </p>
        <p className="stage-card-meta num">{current.time} · 点时间跳回原视频</p>
      </div>

      <div className="stage-log">
        <div className="stage-log-head">
          <span className="live-dot" aria-hidden="true" />
          <span>解析回放</span>
          <span className="stage-log-pct num">{pct}%</span>
        </div>
        <div className="stage-log-bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
        <ol className="stage-log-list">
          {LOG_LINES.slice(0, step + 1).map((line, index) => (
            <li key={line} className={index === step ? "is-slide-in" : undefined}>
              <span className="num">{String(index + 1).padStart(2, "0")}</span>
              {line}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function useHeroShift(): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const progress = Math.min(1, y / (window.innerHeight * 0.9));
      element.style.setProperty("--hero-shift", `${Math.round(progress * 48)}px`);
      element.style.setProperty("--hero-fade", String(1 - progress * 0.55));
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
  }, []);

  return ref;
}

function useStepsProgress(): [React.RefObject<HTMLOListElement | null>, number] {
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
      const total = rect.height + viewport * 0.5;
      const done = viewport * 0.85 - rect.top;
      setProgress(Math.min(1, Math.max(0, done / total)));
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
  }, []);

  return [ref, progress];
}

function useScrollProgress(): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const total = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = total > 0 ? Math.min(1, Math.max(0, window.scrollY / total)) : 0;
      element.style.transform = `scaleX(${ratio})`;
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

  return ref;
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

interface LandingPageProps {
  authed: boolean;
}

export function LandingPage({ authed }: LandingPageProps) {
  const scrolled = useScrolled();
  const heroRef = useHeroShift();
  const [stepsRef, stepsProgress] = useStepsProgress();
  const progressRef = useScrollProgress();
  const [form, setForm] = useState(0);
  const [query, setQuery] = useState("");
  const primaryTo = authed ? "/" : "/login";
  const current = FORMS[form] ?? FORMS[0]!;

  const submitSearch = () => {
    const clean = query.trim();
    navigate(clean ? `/videos?q=${encodeURIComponent(clean)}` : primaryTo);
  };

  return (
    <div className="landing">
      <div className="landing-ambient" aria-hidden="true">
        <span className="ambient-grid" />
        <span className="ambient-orb is-a" />
        <span className="ambient-orb is-b" />
        <span className="ambient-orb is-c" />
        <span className="ambient-beam" />
      </div>
      <div className="scroll-progress" aria-hidden="true">
        <span ref={progressRef} />
      </div>
      <header className={`lnav${scrolled ? " is-scrolled" : ""}`}>
        <div className="lnav-inner">
          <Link to="/" className="brand" aria-label="KnowFlow 首页">
            <FlowMark size={28} decorative />
            <span className="brand-name">KnowFlow</span>
          </Link>
          <nav className="lnav-links" aria-label="页面导航">
            {NAV_LINKS.map((item) => (
              <AnchorLink key={item.href} to={item.href}>
                {item.label}
              </AnchorLink>
            ))}
          </nav>
          <ThemeSwitcher className="mr-1" />
          <button type="button" className="btn btn-sm" onClick={() => navigate(primaryTo)}>
            {authed ? "进入控制台" : "开始使用"}
          </button>
        </div>
      </header>

      <section className="hero">
        <div className="hero-inner" ref={heroRef}>
          <p className="hero-badge hero-in">
            <Sparkles size={13} aria-hidden="true" />
            B 站视频 → 可回跳的知识库
          </p>
          <h1 className="hero-title hero-in">
            把任何视频，
            <br />
            <span className="hero-accent">变成能跳回去的知识</span>
          </h1>
          <p className="hero-lede hero-in" style={{ animationDelay: "60ms" }}>
            在 B 站视频页点一下，插件保存字幕并给出速览、章节和要点卡片，每条结论都能回到原视频的那一句话。
          </p>
          <div className="hero-action hero-in" style={{ animationDelay: "120ms" }}>
            <button
              type="button"
              className="btn btn-accent btn-lg"
              onClick={() => navigate(primaryTo)}
            >
              {authed ? "进入控制台" : "登录并进入控制台"}
              <ArrowIcon />
            </button>
            <AnchorLink className="btn btn-ghost btn-lg" to="#how">
              看看怎么用
            </AnchorLink>
          </div>
          <ul className="hero-proof hero-in" style={{ animationDelay: "160ms" }}>
            <li>
              <CheckCircle2 size={14} aria-hidden="true" />
              每条结论带字幕证据
            </li>
            <li>
              <Clock3 size={14} aria-hidden="true" />
              点时间回到原句
            </li>
            <li>
              <ShieldCheck size={14} aria-hidden="true" />
              资料没有就明确拒答
            </li>
          </ul>

          <div className="stage hero-in" style={{ animationDelay: "200ms" }}>
            <form
              className="ask"
              onSubmit={(event) => {
                event.preventDefault();
                submitSearch();
              }}
            >
              <SearchIcon />
              <input
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder="粘贴 BV 号或视频标题，找回你解析过的视频"
                aria-label="搜索已解析的视频"
              />
              <button type="submit" className="ask-send" aria-label="搜索">
                <ArrowIcon />
              </button>
            </form>
            <StagePreview />
          </div>
        </div>
      </section>

      <section className="section" id="forms">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">插件采集，控制台沉淀，手机回看</h2>
            <p className="lede">不是三套产品：一个后端、一个数据库、一套页面。</p>
          </Reveal>

          <div className="switch" role="tablist" aria-label="产品形态">
            {FORMS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={index === form}
                className={index === form ? "is-active" : undefined}
                onClick={() => setForm(index)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="form-panel" key={current.id}>
            <div className="form-copy">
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
            </div>
            <div className="form-visual" aria-hidden="true">
              <div className="mock">
                <div className="mock-bar">
                  <span className="mock-dot" />
                  <span>{current.label}</span>
                </div>
                <div className="mock-body">
                  <div className="mock-row is-on">
                    <span className="num">05:00</span>
                    <span>先做能跑的最小版本</span>
                  </div>
                  <div className="mock-row">
                    <span className="num">18:00</span>
                    <span>把访谈当成需求文档</span>
                  </div>
                  <div className="mock-row">
                    <span className="num">32:00</span>
                    <span>慢就是快</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section is-alt" id="how">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">四步，从视频页到知识库</h2>
          </Reveal>
          <ol className="steps" ref={stepsRef}>
            <span
              className="steps-rail-fill"
              style={{ ["--steps-progress" as string]: stepsProgress }}
              aria-hidden="true"
            />
            {STEPS.map((step, index) => (
              <li key={step.n}>
                <Reveal index={index}>
                  <span className="step-n num">{step.n}</span>
                  <div>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section" id="capabilities">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">六个部件，一套证据链</h2>
            <p className="lede">从看到一条结论，到确认它确实出自原话，中间没有一步需要你猜。</p>
          </Reveal>
          <dl className="caps">
            {CAPABILITIES.map((item, index) => (
              <div key={item.title}>
                <Reveal index={index % 3}>
                  <dt>{item.title}</dt>
                  <dd>{item.body}</dd>
                </Reveal>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="section is-alt" id="scenes">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">什么视频都能拆</h2>
            <p className="lede">
              只要有字幕，长视频就能变成可以检索、可以引用、可以回到原话的资料。
            </p>
          </Reveal>
          <ul className="scenes">
            {SCENES.map((scene, index) => (
              <li key={scene.name}>
                <Reveal index={index % 4}>
                  <span className="scene-name">{scene.name}</span>
                  <span className="scene-note">{scene.note}</span>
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
          <dl className="rules">
            {RULES.map((item, index) => (
              <div key={item.title}>
                <Reveal index={index}>
                  <dt>{item.title}</dt>
                  <dd>{item.body}</dd>
                </Reveal>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="section is-alt" id="deploy">
        <div className="section-inner">
          <Reveal>
            <h2 className="section-title">本地跑，数据留在你自己的机器上</h2>
          </Reveal>
          <dl className="rules">
            {DEPLOY.map((item, index) => (
              <div key={item.title}>
                <Reveal index={index}>
                  <dt>{item.title}</dt>
                  <dd>{item.body}</dd>
                </Reveal>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="cta">
        <div className="section-inner cta-inner">
          <h2 className="cta-title">把下一个想看的视频，存成能查的资料</h2>
          <button
            type="button"
            className="btn btn-accent btn-lg"
            onClick={() => navigate(primaryTo)}
          >
            {authed ? "进入控制台" : "开始使用"}
            <ArrowIcon />
          </button>
        </div>
      </section>

      <footer className="lfoot">
        <div className="section-inner lfoot-inner">
          <span className="brand">
            <FlowMark size={28} decorative />
            <span className="brand-name">KnowFlow</span>
          </span>
          <p className="lfoot-note">本地部署 · SQLite 单一事实源 · 首版支持 B 站视频页</p>
        </div>
      </footer>
    </div>
  );
}
