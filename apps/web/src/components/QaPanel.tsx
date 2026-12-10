import type { QaScope } from "@knowflow/contracts";

import { QaWorkbench } from "./QaWorkbench";

interface QaPanelProps {
  scope: QaScope;
  title?: string;
  examples?: string[];
  /** 双库范围时用于标注每条引用来自哪个库。 */
  kbNames?: Record<string, string>;
}

/** 窄栏里的问答：复用 QaWorkbench，证据放在回答下方。 */
export function QaPanel({ scope, title, examples, kbNames }: QaPanelProps) {
  return (
    <QaWorkbench
      scope={scope}
      title={title}
      examples={examples}
      kbNames={kbNames}
      layout="stacked"
    />
  );
}