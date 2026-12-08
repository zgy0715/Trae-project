import { useEffect, useState } from "react";

import { HScroll } from "../components/HScroll";
import { Marquee } from "../components/Marquee";
import { FormMock } from "../components/LandingMocks";
import { Reveal } from "../components/Reveal";
import { VeilExpand } from "../components/VeilExpand";
import {
  ArrowIcon,
  CardIcon,
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  DownloadIcon,
  GraphIcon,
  PlayIcon,
  SearchIcon,
  SparkIcon,
  TimelineIcon,
} from "../components/icons";
import { useParallax } from "../lib/use-parallax";
import { useStorySteps } from "../lib/use-story-steps";
import { AnchorLink, Link, navigate } from "../router";
import {
  CAPABILITIES,
  FORMS,
  MARQUEE,
  NAV_MENU,
  RULES,
  STEPS,
  STORY,
  delay,
} from "./landing-content";

const CAP_ICONS = {
  quick: SparkIcon,
  chapters: TimelineIcon,
  cards: CardIcon,
  graph: GraphIcon,
  qa: ChatIcon,
  export: DownloadIcon,
} as const;

interface LandingPageProps {
  authed: boolean;
}

export function LandingPage({ authed }: LandingPageProps) {
  const heroRef = useParallax<HTMLElement>();
  const storyRef = useStorySteps<HTMLDivElement>();
  const [scrolled, setScrolled] = useState(false);
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const primaryTo = authed ? "/videos" : "/login";

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setScrolled(window.scrollY > 24);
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

  const submitSearch = () => {
    const clean = query.trim();
    if (!authed) {
      navigate("/login");
      return;
    }
    navigate(clean ? `/videos?q=${encodeURIComponent(clean)}` : "/videos");
  };

  const openCapability = CAPABILITIES.find((item) => item.id === opened) ?? null;

  return (
    <div className="landing page-stack">
      <header className={`lnav${scrolled ? " is-scrolled" : ""}`}>
        <div className="lnav-inner">
          <Link to="/" className="brand" aria-label="KnowFlow 首页">
            <span className="brand-mark" aria-hidden="true">
              K
            </span>
            <span className="brand-name">KnowFlow</span>
          </Link>

          <nav className="lnav-links" aria-label="页面导航">
            <div className="popnav">
              <button type="button" className="lnav-link" aria-haspopup="true">
                产品
                <ChevronIcon className="lnav-caret" />
              </button>
              <div className="popnav-panel">
                {NAV_MENU.map((item) => (
                  <AnchorLink key={item.title} to={item.href} className="popnav-item">
                    <span className="popnav-title">{item.title}</span>
                    <span className="popnav-body">{item.body}</span>
                  </AnchorLink>
                ))}
              </div>
            </div>
            <AnchorLink to="#how" className="lnav-link">
              怎么用
            </AnchorLink>
            <AnchorLink to="#scenes" className="lnav-link">
              能力
            </AnchorLink>
            <AnchorLink to="#evidence" className="lnav-link">
              证据
            </AnchorLink>
            <AnchorLink to="#deploy" className="lnav-link">
              部署
            </AnchorLink>
          </nav>

          <div className="lnav-actions">
            <Link to={primaryTo} className="lnav-console">
              控制台
            </Link>
            <button type="button" className="btn btn-sm" onClick={() => navigate(primaryTo)}>
              {authed ? "继续学习" : "登录 / 进入"}
            </button>
          </div>
        </div>
      </header>

      <section className="hero" ref={heroRef}>
        <div className="hero-inner">
          <div className="hero-copy">
            <p className="hero-kicker hero-in" style={delay(0)}>
              <SparkIcon />
              B 站视频 → 可跳回证据的知识库
            </p>
            <h1 className="hero-title">
              <span className="line-mask">
                <span style={delay(60)}>任何视频，</span>
              </span>
              <span className="line-mask">
                <span style={delay(160)}>拆成能跳回去的知识</span>
              </span>
            </h1>
            <p className="hero-lede hero-in" style={delay(320)}>
              在视频页点一下，插件保存字幕并解析出速览、章节时间轴和要点卡片。
              每一条结论都绑着原视频里的那一句话，点时间就回到那里。
            </p>

            <form
              className="ask hero-in"
              style={delay(400)}
              onSubmit={(event) => {
                event.preventDefault();
                submitSearch();
              }}
            >
              <SearchIcon />
              <input
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder="搜 BV 号或视频标题"
                aria-label="搜索已解析的视频"
              />
              <button type="submit" className="ask-send" aria-label="搜索">
                <ArrowIcon />
              </button>
            </form>

            <div className="hero-actions hero-in" style={delay(470)}>
              <button type="button" className="btn btn-lg" onClick={() => navigate(primaryTo)}>
                {authed ? "进入控制台" : "登录并进入控制台"}
                <ArrowIcon />
              </button>
              <AnchorLink to="#forms" className="btn btn-lg btn-ghost">
                <PlayIcon />
                看看怎么用
              </AnchorLink>
            </div>

            <ul className="hero-facts hero-in" style={delay(540)}>
              <li>
                <CheckIcon />
                每张卡片至少一段原字幕
              </li>
              <li>
                <CheckIcon />
                没有证据就拒答
              </li>
              <li>
                <CheckIcon />
                数据留在本机
              </li>
            </ul>
          </div>

          <div className="hero-visual" aria-hidden="false">
            <div className="hero-float is-back" data-parallax="0.12">
              <div className="float-head">
                <span>章节</span>
                <span className="mono">3 段</span>
              </div>
              <div className="float-timeline">
                <span style={{ width: "28%" }} />
                <span style={{ width: "22%" }} />
                <span style={{ width: "34%" }} />
              </div>
              <div className="float-lines">
                <i style={{ width: "72%" }} />
                <i style={{ width: "48%" }} />
              </div>
            </div>

            <div className="hero-float is-main" data-parallax="0.26">
              <div className="float-head">
                <span className="float-tag">要点</span>
                <span className="mono">05:00 → 05:42</span>
              </div>
              <p className="float-title">先做能跑的最小版本</p>
              <p className="float-quote">“我们前三个月只做一件事，把最小可用的东西跑起来。”</p>
              <div className="float-foot">
                <span className="float-chip">
                  <PlayIcon />
                  回到原画面
                </span>
                <span className="float-chip is-quiet">概念 · 最小可用</span>
              </div>
            </div>

            <div className="hero-float is-note" data-parallax="0.4">
              <SparkIcon />
              证据来自第 42 段字幕
            </div>
          </div>
        </div>
      </section>

      <section className="band-marquee" aria-label="产品要点滚动">
        <Marquee items={MARQUEE} ariaLabel="产品要点" />
      </section>

      <section className="section" id="forms">
        <div className="section-inner">
          <Reveal>
            <div className="section-head">
              <p className="eyebrow">三种形态，一套系统</p>
              <h2 className="section-title">插件采集，控制台沉淀，手机回看</h2>
              <p className="lede">不是三套产品：一个后端、一个数据库、一套页面。</p>
            </div>
          </Reveal>

          <HScroll ariaLabel="产品形态">
            {FORMS.map((form, index) => (
              <Reveal key={form.id} index={index % 3}>
                <article className="form-card">
                  <p className="form-kicker">{form.kicker}</p>
                  <h3 className="form-title">{form.title}</h3>
                  <p className="form-body">{form.body}</p>
                  <ul className="form-points">
                    {form.points.map((point) => (
                      <li key={point}>
                        <CheckIcon />
                        {point}
                      </li>
                    ))}
                  </ul>
                  <div className={`form-mock is-${form.mock}`}>
                    <FormMock kind={form.mock} />
                  </div>
                </article>
              </Reveal>
            ))}
          </HScroll>
        </div>
      </section>

      <section className="section" id="how">
        <div className="section-inner">
          <div className="how">
            <div className="how-aside">
              <Reveal>
                <p className="eyebrow">使用流程</p>
                <h2 className="section-title">四步上手</h2>
                <p className="lede">
                  从在视频页点一下，到带着引用回到原画面。每一步都有明确的下一步，也都有失败时该看到的话。
                </p>
                <button type="button" className="btn" onClick={() => navigate(primaryTo)}>
                  {authed ? "进入控制台" : "登录并开始"}
                  <ArrowIcon />
                </button>
              </Reveal>
            </div>

            <ol className="how-steps">
              {STEPS.map((step, index) => (
                <li key={step.n}>
                  <Reveal index={index % 2}>
                    <div className="how-step">
                      <span className="how-n mono">{step.n}</span>
                      <div className="how-body">
                        <h3>{step.title}</h3>
                        <p>{step.body}</p>
                        <div className="how-demo mono" aria-label="界面示意">
                          {step.demo.map((line) => (
                            <span key={line}>{line}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </Reveal>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="band-marquee is-quiet" aria-label="适用场景滚动">
        <Marquee
          items={[
            "课程录像",
            "长访谈",
            "播客",
            "纪录片",
            "发布会",
            "游戏攻略",
            "会议记录",
            "技术分享",
          ]}
          ariaLabel="适用场景"
        />
      </section>

      <section className="section" id="scenes">
        <div className="section-inner">
          <Reveal>
            <div className="section-head is-split">
              <div>
                <p className="eyebrow">能力</p>
                <h2 className="section-title">六件事，一件都不含糊</h2>
              </div>
              <p className="lede">
                从速览到导出，每一层都能追到原字幕。点开任意一格看它到底怎么做。
              </p>
            </div>
          </Reveal>

          <ul className="caps">
            {CAPABILITIES.map((item, index) => {
              const Icon = CAP_ICONS[item.id as keyof typeof CAP_ICONS] ?? SparkIcon;
              return (
              <li key={item.id}>
                <Reveal index={index % 3}>
                  <button
                    type="button"
                    className="cap"
                    onClick={() => setOpened(item.id)}
                    aria-haspopup="dialog"
                  >
                    <span className="cap-top">
                      <span className="cap-index mono">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <Icon className="cap-icon" />
                    </span>
                    <span className="cap-title">{item.title}</span>
                    <span className="cap-body">{item.body}</span>
                    <span className="cap-more">
                      看细节
                      <ArrowIcon />
                    </span>
                  </button>
                </Reveal>
              </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section className="section is-warm-band" id="evidence">
        <div className="section-inner">
          <div className="story" ref={storyRef}>
            <div className="story-sticky">
              <p className="eyebrow">证据先于生成</p>
              <h2 className="section-title">每条结论都能对回原话</h2>
              <div className="proof" aria-label="证据核对示意">
                <div className="proof-card">
                  <div className="proof-head">
                    <span className="mono">05:00 → 05:42</span>
                    <span className="proof-badge">已绑定 1 段</span>
                  </div>
                  <p className="proof-title">先做能跑的最小版本</p>
                  <p className="proof-text">
                    先做能跑的最小版本，再做那些听起来更漂亮的功能。
                  </p>
                </div>
                <div className="proof-link" aria-hidden="true">
                  <span />
                  <i />
                  <span />
                </div>
                <div className="proof-source">
                  <span className="mono">第 42 段字幕</span>
                  <p>“我们前三个月只做一件事，把最小可用的东西跑起来。”</p>
                </div>
              </div>
            </div>

            <div className="story-steps">
              {STORY.map((step) => (
                <div className="story-step" key={step.n}>
                  <span className="story-n mono">{step.n}</span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="deploy">
        <div className="section-inner">
          <Reveal>
            <div className="section-head">
              <p className="eyebrow">部署</p>
              <h2 className="section-title">本地跑，数据留在自己的机器上</h2>
            </div>
          </Reveal>
          <ul className="rules">
            {RULES.map((rule, index) => (
              <li key={rule.title}>
                <Reveal index={index}>
                  <h3>{rule.title}</h3>
                  <p>{rule.body}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="cta">
        <div className="section-inner">
          <div className="cta-card">
                <div className="cta-copy">
              <h2>把下一个想看的视频，存成能查的资料</h2>
              <p>登录进控制台，或者先在 B 站视频页用插件试一次。</p>
            </div>
            <div className="cta-actions">
              <button type="button" className="btn btn-lg" onClick={() => navigate(primaryTo)}>
                {authed ? "进入控制台" : "登录并进入"}
                <ArrowIcon />
              </button>
              <AnchorLink to="#forms" className="btn btn-lg btn-ghost is-on-clay">
                了解怎么用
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

      <VeilExpand
        open={openCapability !== null}
        title={openCapability?.title ?? ""}
        onClose={() => setOpened(null)}
      >
        {openCapability && (
          <div className="veil-body">
            <p className="veil-lede">{openCapability.body}</p>
            <p>{openCapability.detail}</p>
            <div className="veil-actions">
              <button type="button" className="btn" onClick={() => navigate(primaryTo)}>
                进控制台看实际效果
                <ArrowIcon />
              </button>
            </div>
          </div>
        )}
      </VeilExpand>
    </div>
  );
}

