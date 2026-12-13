import { useEffect, useState } from "react";

import { Dialog } from "./Dialog";

const STEPS = [
  {
    title: "先把插件连上",
    body: "Web 设置 → 扩展配对 → 生成一次性配对码；打开 B 站任意有字幕的视频，在 KnowFlow 面板的「字幕」页填入配对码。",
  },
  {
    title: "在视频页读取并整理",
    body: "面板识别到当前视频后，点「读取并整理」。它只读这个视频的字幕，生成速览、章节和要点，通常需要几十秒。",
  },
  {
    title: "点时间，跳回原话",
    body: "在速览或要点里点任意时间，播放器会跳到原视频的那一刻。每条结论都带字幕证据，看到不对可以直接核对原话。",
  },
  {
    title: "沉淀成自己的知识库",
    body: "把视频加入知识库后，可以在 Web 里跨视频提问。回答只使用库里的字幕片段，并标出引用；资料没讲到会明确拒答。",
  },
  {
    title: "以后怎么找回来",
    body: "视频库、卡片库和顶栏搜索负责找回内容。主题图谱和跨库候选在知识库底部的「高级」里，不是日常主流程。",
  },
];

interface OnboardingTourProps {
  open: boolean;
  onClose: () => void;
}

/** 首次进入时的 5 步使用指引；也可以从账号菜单重新打开。 */
export function OnboardingTour({ open, onClose }: OnboardingTourProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (open) {
      setStep(0);
    }
  }, [open]);

  const current = STEPS[step] ?? STEPS[0]!;
  const last = step === STEPS.length - 1;

  return (
    <Dialog open={open} title="使用指引" onClose={onClose}>
      <div className="tour">
        <p className="tour-eyebrow">
          新手指引 · 第 {step + 1} / {STEPS.length} 步
        </p>
        <h3 className="tour-title">{current.title}</h3>
        <p className="tour-body">{current.body}</p>
        <div className="tour-dots" aria-hidden="true">
          {STEPS.map((item, index) => (
            <span key={item.title} className={index === step ? "is-current" : ""} />
          ))}
        </div>
        <div className="tour-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            跳过指引
          </button>
          <span className="spacer" />
          {step > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setStep((value) => Math.max(0, value - 1))}
            >
              上一步
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              if (last) {
                onClose();
              } else {
                setStep((value) => Math.min(STEPS.length - 1, value + 1));
              }
            }}
          >
            {last ? "开始使用" : "下一步"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}