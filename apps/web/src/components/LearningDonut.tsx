import { PieChart } from "echarts/charts";
import { TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

import { useTheme } from "../lib/theme";

echarts.use([PieChart, TooltipComponent, CanvasRenderer]);

interface LearningDonutProps {
  parsed: number;
  total: number;
}

/** 学习概览：真实已解析/待解析数量，不把比例包装成正确率。 */
export function LearningDonut({ parsed, total }: LearningDonutProps) {
  const { theme } = useTheme();
  const holder = useRef<HTMLDivElement | null>(null);
  const percent = total > 0 ? Math.round((parsed / total) * 100) : 0;

  useEffect(() => {
    const element = holder.current;
    if (!element) {
      return;
    }
    let chart: echarts.EChartsType | null = null;
    let frame = 0;
    const draw = () => {
      const style = getComputedStyle(document.documentElement);
      const accent = style.getPropertyValue("--accent").trim() || "#1f4bff";
      const track = style.getPropertyValue("--surface-3").trim() || "#e5e8ee";
      const ink = style.getPropertyValue("--ink").trim() || "#1b1c1e";
      chart = echarts.init(element, undefined, { renderer: "canvas" });
      chart.setOption({
        animationDuration: 420,
        tooltip: {
          trigger: "item",
          backgroundColor: style.getPropertyValue("--surface").trim() || "#fff",
          borderColor: style.getPropertyValue("--line-2").trim() || "#ddd",
          textStyle: { color: ink, fontSize: 12 },
          formatter: "{b}: {c} 个",
        },
        series: [
          {
            type: "pie",
            radius: ["72%", "94%"],
            center: ["50%", "50%"],
            silent: false,
            label: { show: false },
            labelLine: { show: false },
            data: [
              { value: parsed, name: "已解析", itemStyle: { color: accent } },
              {
                value: Math.max(0, total - parsed),
                name: "待解析",
                itemStyle: { color: track },
              },
            ],
          },
        ],
      });
    };
    // 等 ThemeProvider 把 data-theme 写到 html 后再读 token。
    frame = window.requestAnimationFrame(draw);
    const observer = new ResizeObserver(() => chart?.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      chart?.dispose();
    };
  }, [parsed, total, theme]);

  return (
    <div
      className="learning-donut"
      role="img"
      aria-label={`${total} 个视频中已解析 ${parsed} 个，共 ${percent}%`}
    >
      <div ref={holder} className="learning-donut-canvas" />
      <span className="learning-donut-label">{percent}%</span>
    </div>
  );
}