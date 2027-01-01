window.__ModuleLoader__.load({
  id: "dsh-lazy-skills",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const React = require("react");
    const h = React.createElement;
    const { useEffect, useState, useCallback } = React;
    const SKILLS_API = "plugins/dsh-lazy-skills";
    const TOOLS_API = "plugins/dsh-lazy-tools-lite";

    function apiUrl(path) {
      return new URL(path.replace(/^\/+/, ""), document.baseURI).toString();
    }

    async function request(url, options) {
      try {
        const r = await fetch(apiUrl(url), {
          credentials: "same-origin",
          ...options,
          headers: options && options.body
            ? { "Content-Type": "application/json", accept: "application/json" }
            : { accept: "application/json" },
        });
        const text = await r.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* ignore */ }
        if (!json || typeof json !== "object") return { ok: false, error: "网络返回异常，请稍后重试。" };
        return json;
      } catch {
        return { ok: false, error: "连接本地服务失败，请稍后再试。" };
      }
    }

    const skillsApi = (path, options) => request(SKILLS_API + "/" + path, options);

    const CSS = [
      ".ltl-page{max-width:920px;margin:0 auto;padding:24px 28px;color:var(--dsw-alias-label-primary,#1f2329);font-size:14px;line-height:1.55}",
      ".ltl-head{display:flex;align-items:flex-start;gap:16px;margin-bottom:18px}",
      ".ltl-title{margin:0;font-size:24px;font-weight:650;letter-spacing:-.01em}",
      ".ltl-sub{margin:6px 0 0;color:var(--dsw-alias-label-secondary,#646a73);font-size:13px}",
      ".ltl-card{border:1px solid var(--dsw-alias-border-l2,#d9dce3);border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);padding:16px 18px;margin-bottom:14px;box-shadow:0 1px 2px rgba(0,0,0,.03)}",
      ".ltl-toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px}",
      ".ltl-search{flex:1 1 240px;font:inherit;padding:8px 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,#d9dce3);background:var(--dsw-alias-bg-layer-2,#f5f6f8);color:var(--dsw-alias-label-primary,#1f2329)}",
      ".ltl-list{max-height:420px;overflow:auto;margin:0 -6px}",
      ".ltl-item{display:flex;gap:10px;align-items:flex-start;padding:10px 8px;border-radius:9px;border-bottom:1px solid var(--dsw-alias-border-l1,#e1e4e8);cursor:pointer}",
      ".ltl-item:last-child{border-bottom:0}",
      ".ltl-item:hover{background:var(--dsw-alias-bg-layer-2,#f5f6f8)}",
      ".ltl-item-disabled{cursor:default;opacity:.75}",
      ".ltl-item input{margin-top:4px;accent-color:var(--dsw-alias-brand-primary,#3b6ef6)}",
      ".ltl-name{font-weight:600;font-size:13px;overflow-wrap:anywhere}",
      ".ltl-desc{display:block;color:var(--dsw-alias-label-secondary,#646a73);font-size:12px;margin-top:2px;overflow-wrap:anywhere}",
      ".ltl-badge{display:inline-block;margin-left:7px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600;background:var(--dsw-alias-bg-layer-2,#eef2f7);color:var(--dsw-alias-label-secondary,#646a73);vertical-align:1px}",
      ".ltl-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}",
      ".ltl-btn{font:inherit;font-size:13px;padding:8px 15px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,#d9dce3);background:var(--dsw-alias-bg-layer-2,#f5f6f8);color:var(--dsw-alias-label-primary,#1f2329);cursor:pointer}",
      ".ltl-primary{border-color:var(--dsw-alias-brand-primary,#3b6ef6);background:var(--dsw-alias-brand-primary,#3b6ef6);color:#fff;font-weight:600}",
      ".ltl-btn:disabled{opacity:.5;cursor:not-allowed}",
      ".ltl-note{color:var(--dsw-alias-label-secondary,#646a73);font-size:12px;margin:0 0 12px}",
      ".ltl-empty{color:var(--dsw-alias-label-secondary,#646a73);font-size:13px;padding:18px 8px;text-align:center}",
      ".ltl-msg{padding:10px 12px;border-radius:9px;margin-bottom:12px;font-size:13px;border:1px solid var(--dsw-alias-border-l2,#d9dce3);background:var(--dsw-alias-bg-layer-2,#f5f6f8)}",
      ".ltl-msg-ok{border-color:var(--dsw-alias-state-success-primary,#1a7f37)}",
      ".ltl-msg-err{border-color:var(--dsw-alias-state-error-primary,#d13438)}",
    ].join("\n");

    function SettingsPage() {
      const [data, setData] = useState(null);
      const [selected, setSelected] = useState(() => new Set());
      const [query, setQuery] = useState("");
      const [loading, setLoading] = useState(true);
      const [saving, setSaving] = useState(false);
      const [message, setMessage] = useState(null);

      const load = useCallback(async () => {
        setLoading(true);
        const r = await skillsApi("settings");
        setLoading(false);
        if (!r.ok) {
          setMessage({ type: "error", text: r.error || "读取技能设置失败。" });
          return;
        }
        setData(r);
        setSelected(new Set((r.skills || []).filter((skill) => skill.resident).map((skill) => skill.name)));
      }, []);

      useEffect(() => { void load(); }, [load]);

      function toggle(name) {
        if (!data || !data.enabled || !data.canEdit) return;
        setSelected((prev) => {
          const next = new Set(prev);
          if (next.has(name)) next.delete(name); else next.add(name);
          return next;
        });
        setMessage(null);
      }

      async function save(reset) {
        if (!data || saving || !data.enabled || !data.canEdit) return;
        const residentSkills = reset ? [] : Array.from(selected);
        setSaving(true); setMessage(null);
        const r = await skillsApi("settings", { method: "POST", body: JSON.stringify({ residentSkills }) });
        setSaving(false);
        if (!r.ok) { setMessage({ type: "error", text: r.error || "保存失败。" }); return; }
        await load();
        setMessage({ type: "ok", text: reset ? "已清空常驻技能。" : "技能常驻设置已保存。" });
      }

      const keyword = query.trim().toLowerCase();
      const skills = (data && Array.isArray(data.skills) ? data.skills : []).filter((skill) => !keyword || skill.name.toLowerCase().includes(keyword) || String(skill.description || "").toLowerCase().includes(keyword));
      const listDisabled = saving || !data || !data.enabled || !data.canEdit;

      return h("div", { className: "ltl-page" },
        h("style", null, CSS),
        h("div", { className: "ltl-head" },
          h("div", null,
            h("h2", { className: "ltl-title" }, "懒加载"),
            h("p", { className: "ltl-sub" }, "按需加载技能目录，把必须常驻的技能保留在可见目录里。设置保存到当前 profile，升级插件不会覆盖。")
          )
        ),
        message ? h("div", { className: "ltl-msg " + (message.type === "ok" ? "ltl-msg-ok" : "ltl-msg-err"), role: "status" }, message.text) : null,
        !loading && data && !data.enabled ? h("p", { className: "ltl-note" }, "技能懒加载当前未启用（enabled/searchTool 关闭），请先在插件设置中启用后再保存常驻技能。") : null,
        !loading && data && !data.canEdit ? h("p", { className: "ltl-note" }, "当前 profile 不支持通过设置页保存配置。") : null,
        loading ? h("div", { className: "ltl-empty" }, "正在读取设置…") : null,
        !loading && data ? h("div", null,
          h("div", { className: "ltl-card" },
            h("div", { className: "ltl-toolbar" },
              h("input", { className: "ltl-search", type: "search", value: query, onChange: (e) => setQuery(e.target.value), placeholder: "搜索技能名或说明" }),
              h("button", { type: "button", className: "ltl-btn", disabled: saving, onClick: () => void load() }, "刷新")
            ),
            h("div", { className: "ltl-list" },
              skills.length === 0 ? h("div", { className: "ltl-empty" }, "没有匹配的技能。") : skills.map((skill) => h("label", { key: skill.name, className: "ltl-item" + (listDisabled ? " ltl-item-disabled" : "") },
                h("input", { type: "checkbox", checked: selected.has(skill.name), disabled: listDisabled, onChange: () => toggle(skill.name) }),
                h("span", { style: { minWidth: 0 } },
                  h("span", { className: "ltl-name" }, skill.name, skill.resident ? h("span", { className: "ltl-badge" }, "常驻目录") : null),
                  skill.description ? h("span", { className: "ltl-desc" }, skill.description) : null
                )
              ))
            )
          ),
          h("div", { className: "ltl-actions" },
            h("button", { type: "button", className: "ltl-btn ltl-primary", disabled: listDisabled, onClick: () => void save(false) }, saving ? "保存中…" : "保存技能设置"),
            h("button", { type: "button", className: "ltl-btn", disabled: listDisabled, onClick: () => void save(true) }, "清空常驻技能")
          )
        ) : null
      );
    }

    async function toolsPageAvailable() {
      try {
        const r = await fetch(apiUrl(TOOLS_API + "/settings"), { credentials: "same-origin", headers: { accept: "application/json" } });
        if (!r.ok) return false;
        const j = await r.json();
        return Boolean(j && j.ok && j.capabilities && j.capabilities.skillsTab === true);
      } catch { return false; }
    }

    function apply(ctx) {
      let alive = true;
      if (typeof ctx.effect === "function") {
        try { ctx.effect(() => () => { alive = false; }); } catch { /* ignore */ }
      }
      const timer = setTimeout(async () => {
        const hasToolsPage = await toolsPageAvailable();
        if (!alive || hasToolsPage) return;
        try {
          ctx.slots.inject("settings.section", () => ctx.slots.register({
            name: "settings.section",
            id: "lazyload",
            order: 37,
            label: () => "懒加载",
          }, SettingsPage));
        } catch { /* ignore */ }
      }, 350);
      if (typeof ctx.effect === "function") {
        try { ctx.effect(() => () => clearTimeout(timer)); } catch { clearTimeout(timer); }
      }
    }

    exports.apply = apply;
    exports.inject = ["slots"];
    exports.name = "dsh-lazy-skills-client";
    return module.exports;
  }
});
