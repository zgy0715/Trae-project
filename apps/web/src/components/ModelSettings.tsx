import { useEffect, useState, type FormEvent } from "react";

import {
  clearLlmSettings,
  getLlmSettings,
  saveLlmSettings,
  testLlmSettings,
  type LlmConfigInput,
  type LlmSettings,
} from "../llm-api";
import { ErrorBar, NoticeBar } from "./Bars";
import { SkeletonBlock } from "./Skeleton";
import { errorMessage } from "../lib/format";

interface LlmFormState {
  provider: string;
  base_url: string;
  model: string;
  json_mode: boolean;
  api_key: string;
}

function llmFormFromSettings(data: LlmSettings): LlmFormState {
  if (data.personal) {
    return {
      provider: data.personal.provider,
      base_url: data.personal.base_url,
      model: data.personal.model,
      json_mode: data.personal.json_mode,
      api_key: "",
    };
  }
  const preset = data.presets.find((item) => item.key === "deepseek") ?? data.presets[0];
  return {
    provider: preset?.key ?? "deepseek",
    base_url: preset?.base_url ?? "",
    model: preset?.model ?? "",
    json_mode: preset?.json_mode ?? true,
    api_key: "",
  };
}

function llmProviderLabel(data: LlmSettings, key: string): string {
  return data.presets.find((item) => item.key === key)?.label ?? key;
}

interface ModelSettingsProps {
  userId: string;
  hidden: boolean;
}

export function ModelSettings({ userId, hidden }: ModelSettingsProps) {
  const [llm, setLlm] = useState<LlmSettings | null>(null);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [llmNotice, setLlmNotice] = useState<string | null>(null);
  const [llmBusy, setLlmBusy] = useState<null | "save" | "test" | "clear">(null);
  const [llmEditing, setLlmEditing] = useState(false);
  const [llmForm, setLlmForm] = useState<LlmFormState>({
    provider: "deepseek",
    base_url: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    json_mode: true,
    api_key: "",
  });

  useEffect(() => {
    let active = true;
    setLlm(null);
    setLlmError(null);
    getLlmSettings()
      .then((data) => {
        if (!active) {
          return;
        }
        setLlm(data);
        setLlmEditing(false);
        setLlmForm(llmFormFromSettings(data));
      })
      .catch((caught: unknown) => {
        if (active) {
          setLlmError(`模型配置未能读取。${errorMessage(caught)}`);
        }
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const updateLlmForm = (patch: Partial<LlmFormState>) => {
    setLlmForm((current) => ({ ...current, ...patch }));
  };

  const llmInput = (): LlmConfigInput => {
    const apiKey = llmForm.api_key.trim();
    return {
      provider: llmForm.provider,
      base_url: llmForm.base_url.trim(),
      model: llmForm.model.trim(),
      json_mode: llmForm.json_mode,
      ...(apiKey ? { api_key: apiKey } : {}),
    };
  };

  const applyLlmPreset = (key: string) => {
    const preset = llm?.presets.find((item) => item.key === key);
    setLlmForm((current) => ({
      ...current,
      provider: key,
      base_url: preset?.base_url ?? current.base_url,
      model: preset?.model ?? current.model,
      json_mode: preset?.json_mode ?? current.json_mode,
      api_key: "",
    }));
  };

  const beginLlmEdit = () => {
    if (llm) {
      setLlmForm(llmFormFromSettings(llm));
    }
    setLlmEditing(true);
    setLlmError(null);
    setLlmNotice(null);
  };

  const cancelLlmEdit = () => {
    if (llm) {
      setLlmForm(llmFormFromSettings(llm));
    }
    setLlmEditing(false);
    setLlmError(null);
  };

  const saveLlm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLlmBusy("save");
    setLlmError(null);
    setLlmNotice(null);
    try {
      const data = await saveLlmSettings(llmInput());
      setLlm(data);
      setLlmEditing(true);
      setLlmForm(llmFormFromSettings(data));
      setLlmNotice("模型配置已保存，之后的解析和问答会使用它。");
    } catch (caught) {
      setLlmError(errorMessage(caught));
    } finally {
      setLlmBusy(null);
    }
  };

  const testLlm = async () => {
    setLlmBusy("test");
    setLlmError(null);
    setLlmNotice(null);
    try {
      const result = await testLlmSettings(llmInput());
      setLlmNotice(
        `连接成功：${result.model} · ${result.latency_ms}ms · ${result.reply || "OK"}`,
      );
    } catch (caught) {
      setLlmError(errorMessage(caught));
    } finally {
      setLlmBusy(null);
    }
  };

  const resetLlm = async () => {
    if (!window.confirm("恢复为服务端默认模型？已保存的个人 Key 会被删除。")) {
      return;
    }
    setLlmBusy("clear");
    setLlmError(null);
    setLlmNotice(null);
    try {
      const data = await clearLlmSettings();
      setLlm(data);
      setLlmEditing(false);
      setLlmForm(llmFormFromSettings(data));
      setLlmNotice("已恢复服务端默认模型。");
    } catch (caught) {
      setLlmError(errorMessage(caught));
    } finally {
      setLlmBusy(null);
    }
  };

  const llmPreset = llm?.presets.find((item) => item.key === llmForm.provider) ?? null;
  const personalTargetChanged = Boolean(
    llm?.personal &&
      (llm.personal.provider !== llmForm.provider ||
        llm.personal.base_url.replace(/\/+$/, "") !==
          llmForm.base_url.trim().replace(/\/+$/, "")),
  );

  return (
    <section className="setting-card" hidden={hidden}>
      <header className="setting-head">
        <div>
          <h2 className="setting-title">模型</h2>
          <p className="setting-hint">
            默认使用服务端 Key；也可以换成自己的厂商，或本机 Ollama。
          </p>
        </div>
      </header>
      <div className="setting-body">
        <ErrorBar message={llmError} onDismiss={() => setLlmError(null)} />
        <NoticeBar message={llmNotice} onDismiss={() => setLlmNotice(null)} />
        {llm === null && llmError === null && (
          <div aria-busy="true">
            <SkeletonBlock className="sk-line" />
            <SkeletonBlock className="sk-line is-short" />
          </div>
        )}
        {llm && (
          <>
            <div className="llm-status">
              <span className={`badge ${llm.source === "personal" ? "is-ok" : "is-idle"}`}>
                {llm.source === "personal" ? "我的配置" : "服务端默认"}
              </span>
              <span>
                {llm.source === "personal" && llm.personal
                  ? `${llmProviderLabel(llm, llm.personal.provider)} / ${llm.personal.model}${
                      llm.personal.key_set
                        ? ` · Key ${llm.personal.key_hint ?? "已保存"}`
                        : " · 无需 Key"
                    }`
                  : `${llm.server.provider} / ${llm.server.model}${
                      llm.server.configured ? "" : " · 未配置 Key"
                    }`}
              </span>
            </div>
            {!llmEditing ? (
              <div className="llm-actions">
                <button type="button" className="btn btn-sm" onClick={beginLlmEdit}>
                  {llm.source === "personal" ? "修改配置" : "使用我自己的模型"}
                </button>
                {llm.source === "personal" && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void testLlm()}
                    disabled={llmBusy !== null}
                  >
                    {llmBusy === "test" ? "测试中" : "测试连接"}
                  </button>
                )}
                {llm.source === "personal" && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void resetLlm()}
                    disabled={llmBusy !== null}
                  >
                    {llmBusy === "clear" ? "恢复中" : "恢复服务端默认"}
                  </button>
                )}
              </div>
            ) : (
              <form className="llm-form" onSubmit={saveLlm}>
                <label className="field">
                  <span>厂商</span>
                  <select
                    className="input"
                    value={llmForm.provider}
                    onChange={(event) => applyLlmPreset(event.target.value)}
                  >
                    {llm.presets.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                {llmPreset && <p className="inline-note">{llmPreset.note}</p>}
                <label className="field">
                  <span>接口地址</span>
                  <input
                    className="input"
                    value={llmForm.base_url}
                    onChange={(event) => updateLlmForm({ base_url: event.target.value })}
                    placeholder="https://api.example.com/v1"
                    spellCheck={false}
                  />
                </label>
                <label className="field">
                  <span>模型名</span>
                  <input
                    className="input"
                    value={llmForm.model}
                    onChange={(event) => updateLlmForm({ model: event.target.value })}
                    placeholder="deepseek-chat"
                    spellCheck={false}
                  />
                </label>
                <label className="field">
                  <span>API Key</span>
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    value={llmForm.api_key}
                    onChange={(event) => updateLlmForm({ api_key: event.target.value })}
                    placeholder={
                      personalTargetChanged
                        ? "更换厂商/地址后需重新填写 Key"
                        : llm.personal?.key_set
                          ? "已保存，留空保持不变"
                          : "粘贴你的 Key；本地模型可留空"
                    }
                    spellCheck={false}
                  />
                </label>
                {personalTargetChanged && (
                  <p className="inline-note">
                    更换厂商或接口地址不会复用已保存的 Key，保存时请重新填写。
                  </p>
                )}
                <p className="inline-note">
                  {llmPreset?.requires_key
                    ? "Key 只保存在服务端数据库，加密存储；接口只返回尾号。"
                    : "Ollama / 自建服务可以不填 Key。"}
                </p>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={llmForm.json_mode}
                    onChange={(event) => updateLlmForm({ json_mode: event.target.checked })}
                  />
                  <span>发送 response_format=json_object（本地模型不支持时关闭）</span>
                </label>
                <div className="llm-actions">
                  <button type="submit" className="btn btn-sm" disabled={llmBusy !== null}>
                    {llmBusy === "save" ? "保存中" : "保存并使用"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void testLlm()}
                    disabled={llmBusy !== null}
                  >
                    {llmBusy === "test" ? "测试中" : "测试连接"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={cancelLlmEdit}
                    disabled={llmBusy !== null}
                  >
                    取消
                  </button>
                </div>
              </form>
            )}
          </>
        )}
        {llmError && llm === null && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => window.location.reload()}
          >
            刷新页面重试
          </button>
        )}
      </div>
    </section>
  );
}
