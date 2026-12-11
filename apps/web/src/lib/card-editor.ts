import type { CardPatch, LearningCard } from "@knowflow/contracts";

type EditableCard = Pick<LearningCard,
  "title" | "explanation" | "user_title" | "user_explanation" | "user_note">;

export const CARD_FIELD_LIMITS = { title: 200, explanation: 20_000, note: 20_000 };
const FIELD_LABELS = { title: "标题", explanation: "说明", note: "笔记" };
const PATCH_FIELDS = { title: "user_title", explanation: "user_explanation", note: "user_note" } as const;

export interface CardDraft { title: string; explanation: string; note: string }

export interface CardEditorState {
  values: CardDraft;
  dirty: boolean;
  saving: boolean;
  confirmingDiscard: boolean;
  error: string | null;
}

function valuesFromCard(card: EditableCard): CardDraft {
  return { title: card.user_title ?? card.title,
    explanation: card.user_explanation ?? card.explanation, note: card.user_note ?? "" };
}

/** 两个入口共用保存生命周期；重复点击在 React 更新按钮前也只能发送一次。 */
export function createCardEditor(card: EditableCard, persist: (patch: CardPatch) => Promise<LearningCard>) {
  let initial = valuesFromCard(card);
  let state: CardEditorState = { values: { ...initial }, dirty: false,
    saving: false, confirmingDiscard: false, error: null };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<CardEditorState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    change(field: keyof CardDraft, value: string) {
      if (state.saving) return;
      const values = { ...state.values, [field]: value };
      const dirty = (Object.keys(initial) as (keyof CardDraft)[])
        .some((key) => values[key].trim() !== initial[key].trim());
      publish({ values, dirty, error: null, confirmingDiscard: false });
    },
    requestClose() {
      if (state.saving) return false;
      if (!state.dirty) return true;
      publish({ confirmingDiscard: !state.confirmingDiscard });
      return false;
    },
    keepEditing() { publish({ confirmingDiscard: false }); },
    showDiscardPrompt() {
      if (!state.saving) publish({ confirmingDiscard: true });
    },
    discard() {
      if (state.saving) return false;
      publish({ values: { ...initial }, dirty: false, error: null, confirmingDiscard: false });
      return true;
    },
    async save(): Promise<LearningCard | null> {
      if (state.saving || !state.dirty) return null;
      const patch: CardPatch = {};
      for (const field of Object.keys(initial) as (keyof CardDraft)[]) {
        const value = state.values[field].trim();
        if ([...value].length > CARD_FIELD_LIMITS[field]) {
          publish({ error: `${FIELD_LABELS[field]}最多 ${CARD_FIELD_LIMITS[field]} 字，请缩短后再保存。` });
          return null;
        }
        if (value !== initial[field].trim()) patch[PATCH_FIELDS[field]] = value || null;
      }
      publish({ saving: true, error: null, confirmingDiscard: false });
      try {
        const saved = await persist(patch);
        initial = valuesFromCard(saved);
        publish({ values: { ...initial }, dirty: false });
        return saved;
      } catch (caught) {
        publish({ error: caught instanceof Error && caught.message
          ? caught.message : "暂时无法保存，内容还在，请稍后重试。" });
        return null;
      } finally {
        publish({ saving: false });
      }
    },
  };
}
