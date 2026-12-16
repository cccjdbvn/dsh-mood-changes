window.__ModuleLoader__.load({
  id: 'dsh-mood-changes',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useCallback } = React;
    const h = React.createElement;

    // ── shared store: one poll, two slots (pill in dock, card in overlay) ──
    const shared = {
      data: null,
      cardOpen: false,
      subs: new Set(),
    };
    function notify() { shared.subs.forEach(fn => fn()); }

    function useShared() {
      const [, force] = useState(0);
      useEffect(() => {
        const fn = () => force(x => x + 1);
        shared.subs.add(fn);
        return () => { shared.subs.delete(fn); };
      }, []);
      return shared;
    }

    async function fetchState() {
      try {
        const resp = await fetch('/dsh-mood-changes/state');
        if (!resp.ok) return;
        const data = await resp.json();
        shared.data = data;
        notify();
      } catch (e) { /* server may not be ready */ }
    }

    // ── bars ──
    function Bar({ label, value, color }) {
      const pct = Math.min(100, Math.max(0, value));
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 } },
        h('span', { style: { width: 32, fontSize: 12, textAlign: 'right', color: 'var(--dsw-alias-text-secondary, #9ca3af)' } }, label),
        h('div', { style: { flex: 1, height: 14, background: 'var(--dsw-alias-bg-tertiary, #374151)', borderRadius: 4, position: 'relative', overflow: 'hidden' } },
          h('div', {
            style: { width: pct + '%', height: '100%', background: color, borderRadius: 4, transition: 'width 0.3s ease' }
          }),
        ),
        h('span', { style: { width: 36, fontSize: 11, textAlign: 'right', color: 'var(--dsw-alias-text-secondary, #9ca3af)', fontVariantNumeric: 'tabular-nums' } }, value.toFixed(1)),
      );
    }

    // 面板「上次掷骰」一行：思念 / 无聊分别显示上次掷骰命中与否、距现在多少分钟。
    function rollText(label, info, nightPaused) {
      if (nightPaused) return `${label}：夜晚停掷`;
      const last = info?.lastRoll || 0;
      if (!last) return `${label}：未掷过`;
      const mins = Math.max(0, Math.floor((Date.now() - last) / 60000));
      return `${label}：${info.lastRollHit ? '掷中' : '未掷中'} · ${mins}分钟前`;
    }

    const cellStyle = {
      padding: '3px 6px', textAlign: 'left', fontSize: 11,
      color: 'var(--dsw-alias-text-primary, #d1d5db)',
      borderBottom: '1px solid var(--dsw-alias-border, #374151)',
    };

    // ── pill (conversation.composer.dock) ──
    function MoodPill() {
      const s = useShared();
      const state = s.data;
      if (!state) return null;
      const m = state.missing?.value || 0;
      const b = state.boredom?.value || 0;
      const isMissing = m >= b;
      const label = isMissing ? '思念' : '无聊';
      const bg = isMissing ? '#ec4899' : '#94a3b8';
      const value = Math.max(m, b);

      return h('button', {
        onClick: () => {
          shared.cardOpen = true;
          notify();
          fetchState();
        },
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4,
          padding: '2px 8px', borderRadius: 12, border: `1.5px solid ${bg}`,
          background: 'transparent', cursor: 'pointer',
          fontSize: 12, lineHeight: '20px',
          color: 'var(--dsw-alias-text-primary, #d1d5db)',
          fontFamily: 'inherit',
        },
        title: label,
      },
        h('span', {
          style: {
            width: 16, height: 16, borderRadius: '50%',
            background: bg, display: 'inline-block', flexShrink: 0,
          }
        }),
        `${label} ${value.toFixed(1)}`,
      );
    }

    // ── card (shell.overlay) ──
    function MoodCard() {
      const s = useShared();
      const state = s.data;
      const [view, setView] = useState('bars'); // 'bars' | 'log'
      const [logDate, setLogDate] = useState('');
      const [logEntries, setLogEntries] = useState([]);
      const [logBlock, setLogBlock] = useState('');

      useEffect(() => {
        setLogDate(new Date().toISOString().slice(0, 10));
      }, []);

      const fetchLog = useCallback(async (date, block) => {
        try {
          const params = new URLSearchParams({ date });
          if (block) params.set('block', block);
          const resp = await fetch('/dsh-mood-changes/log?' + params.toString());
          const data = await resp.json();
          setLogEntries(data.entries || []);
        } catch (e) {
          setLogEntries([]);
        }
      }, []);

      useEffect(() => {
        if (view === 'log' && logDate) fetchLog(logDate, logBlock);
      }, [view, logDate, logBlock, fetchLog]);

      const close = () => { shared.cardOpen = false; notify(); };
      if (!state) return null;

      const BLOCK_OPTIONS = ['', '思念', '无聊'];

      return h('div', {
        style: {
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center',
        }
      },
        h('div', { onClick: close, style: { position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)' } }),
        h('div', {
          style: {
            position: 'relative', width: 360, maxHeight: '80vh',
            background: 'var(--dsw-alias-bg-primary, #1f2937)',
            borderRadius: 12, padding: 20, overflowY: 'auto',
            color: 'var(--dsw-alias-text-primary, #d1d5db)',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
          }
        },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 } },
            h('span', { style: { fontWeight: 600, fontSize: 16 } }, view === 'bars' ? '情绪面板' : '情绪日志'),
            h('div', { style: { display: 'flex', gap: 8 } },
              view === 'bars' ? h('button', {
                onClick: () => setView('log'),
                style: { background: 'none', border: '1px solid var(--dsw-alias-border, #4b5563)', borderRadius: 6, color: 'var(--dsw-alias-text-primary, #d1d5db)', padding: '2px 10px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }
              }, '查看日志') : h('button', {
                onClick: () => setView('bars'),
                style: { background: 'none', border: '1px solid var(--dsw-alias-border, #4b5563)', borderRadius: 6, color: 'var(--dsw-alias-text-primary, #d1d5db)', padding: '2px 10px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }
              }, '← 返回'),
              h('button', {
                onClick: close,
                style: { background: 'none', border: 'none', color: 'var(--dsw-alias-text-secondary, #9ca3af)', fontSize: 18, cursor: 'pointer', lineHeight: 1, fontFamily: 'inherit' }
              }, '×'),
            ),
          ),

          view === 'bars' ?
            h('div', null,
              h(Bar, { key: 'missing', label: '思念', value: state.missing?.value || 0, color: '#ec4899' }),
              h(Bar, { key: 'boredom', label: '无聊', value: state.boredom?.value || 0, color: '#94a3b8' }),
              // 上次掷骰状态：一行小字。
              h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-text-secondary, #9ca3af)', margin: '10px 0 0', borderTop: '1px solid var(--dsw-alias-border, #4b5563)', paddingTop: 8 } },
                `${rollText('思念', state.missing, state.rollNightPaused)}　　${rollText('无聊', state.boredom, state.rollNightPaused)}`
              ),
            )
          :
            h('div', null,
              h('div', { style: { display: 'flex', gap: 8, marginBottom: 12 } },
                h('input', {
                  type: 'date', value: logDate,
                  onChange: e => setLogDate(e.target.value),
                  style: { background: 'var(--dsw-alias-bg-secondary, #374151)', color: 'var(--dsw-alias-text-primary, #d1d5db)', border: '1px solid var(--dsw-alias-border, #4b5563)', borderRadius: 6, padding: '4px 8px', fontSize: 12, fontFamily: 'inherit' }
                }),
                h('select', {
                  value: logBlock,
                  onChange: e => setLogBlock(e.target.value),
                  style: { background: 'var(--dsw-alias-bg-secondary, #374151)', color: 'var(--dsw-alias-text-primary, #d1d5db)', border: '1px solid var(--dsw-alias-border, #4b5563)', borderRadius: 6, padding: '4px 8px', fontSize: 12, fontFamily: 'inherit' }
                },
                  ...BLOCK_OPTIONS.map(b => h('option', { key: b, value: b }, b || '全部'))
                ),
              ),
              h('div', { style: { maxHeight: 400, overflowY: 'auto', fontSize: 11 } },
                logEntries.length === 0 ?
                  h('div', { style: { color: 'var(--dsw-alias-text-secondary, #9ca3af)', textAlign: 'center', padding: 20 } }, '暂无记录')
                :
                  h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
                    h('thead', null,
                      h('tr', null,
                        h('th', { style: cellStyle }, '时间'),
                        h('th', { style: cellStyle }, '情绪'),
                        h('th', { style: cellStyle }, '变化'),
                        h('th', { style: cellStyle }, '原因'),
                      )
                    ),
                    h('tbody', null,
                      ...logEntries.map((e, i) =>
                        h('tr', { key: i },
                          h('td', { style: cellStyle }, e.time),
                          h('td', { style: cellStyle }, e.emotion),
                          h('td', { style: { ...cellStyle, fontVariantNumeric: 'tabular-nums' } },
                            e.change != null ? e.change : e.delta),
                          h('td', { style: { ...cellStyle, maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, e.reason),
                        )
                      )
                    )
                  )
              ),
            )
        )
      );
    }

    function MoodOverlay() {
      const s = useShared();
      if (!s.cardOpen) return null;
      return h(MoodCard);
    }

    // ── settings tab ──
    function fieldText(field, value) {
      if (field.kind === 'list') return Array.isArray(value) ? value.join('\n') : '';
      return value == null ? '' : String(value);
    }

    function parseDraft(field, text) {
      if (field.kind === 'number') {
        const t = String(text ?? '').trim();
        if (t === '') return { blank: true, value: null };
        const n = Number(t);
        return Number.isFinite(n) ? { blank: false, value: n } : { error: '必须是数字' };
      }
      if (field.kind === 'list') {
        const list = String(text ?? '').split(/[\n,，]/).map(s => s.trim()).filter(Boolean);
        return { blank: list.length === 0, value: list };
      }
      const s = String(text ?? '');
      return { blank: s.trim() === '', value: s };
    }

    const settingsInputStyle = {
      width: '100%', boxSizing: 'border-box',
      background: 'var(--dsw-alias-bg-secondary, #374151)',
      color: 'var(--dsw-alias-text-primary, #d1d5db)',
      border: '1px solid var(--dsw-alias-border, #4b5563)',
      borderRadius: 6, padding: '5px 9px', fontSize: 14, fontFamily: 'inherit',
    };

    const settingsButtonStyle = {
      background: 'none', border: '1px solid var(--dsw-alias-border, #4b5563)', borderRadius: 6,
      color: 'var(--dsw-alias-text-primary, #d1d5db)', padding: '4px 14px', fontSize: 14,
      cursor: 'pointer', fontFamily: 'inherit',
    };

    function SettingsInput({ label, value, onChange, description, accent, kind }) {
      const inputStyle = accent
        ? { ...settingsInputStyle, borderColor: accent + '66', caretColor: accent }
        : settingsInputStyle;
      return h('div', {
        style: {
          display: 'grid',
          gridTemplateColumns: 'minmax(110px, 168px) 1fr',
          gap: '6px 12px',
          alignItems: 'start',
          marginBottom: 12,
        },
      },
        h('div', { style: { fontSize: 14, paddingTop: 5 } }, label),
        h('div', null,
          kind === 'list'
            ? h('textarea', {
                value: value ?? '',
                onChange: e => onChange(e.target.value),
                rows: 3,
                placeholder: '一行一个',
                style: { ...inputStyle, minHeight: 76, resize: 'vertical', lineHeight: 1.7 },
              })
            : h('input', {
                value: value ?? '',
                onChange: e => onChange(e.target.value),
                style: inputStyle,
              }),
          description
            ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-text-secondary, #9ca3af)', marginTop: 3, lineHeight: 1.5 } }, description)
            : null,
        ),
      );
    }

    const SETTINGS_SECTIONS = [
      { id: 'config', title: '插件配置', color: '#94a3b8' },
      { id: 'change', title: '增减', color: '#34d399' },
      { id: 'cooldown', title: '冷却', color: '#60a5fa' },
      { id: 'night', title: '夜间', color: '#a78bfa' },
    ];
    const TUNING_GROUP_BY_ID = { change: '增减', cooldown: '冷却', night: '夜间' };

    function MoodSettingsTab() {
      const [config, setConfig] = useState(null);
      const [configDraft, setConfigDraft] = useState({});
      const [tuning, setTuning] = useState(null);
      const [tuningDraft, setTuningDraft] = useState({});
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [busy, setBusy] = useState('');
      const [view, setView] = useState('config');

      const loadAll = useCallback(async () => {
        setError('');
        try {
          const [cr, tr] = await Promise.all([
            fetch('/dsh-mood-changes/config', { cache: 'no-store' }),
            fetch('/dsh-mood-changes/tuning', { cache: 'no-store' }),
          ]);
          const [cb, tb] = await Promise.all([cr.json(), tr.json()]);
          if (!cb.ok) throw new Error(cb.error || '读取插件配置失败');
          if (!tb.ok) throw new Error(tb.error || '读取运行参数失败');

          setConfig(cb);
          const cd = {};
          for (const field of cb.fields) cd[field.key] = fieldText(field, cb.values[field.key]);
          setConfigDraft(cd);

          setTuning(tb);
          const td = {};
          for (const field of tb.fields) td[field.path] = String(tb.values[field.path] ?? '');
          setTuningDraft(td);
        } catch (e) {
          setError(String(e?.message || e));
        }
      }, []);

      useEffect(() => { loadAll(); }, [loadAll]);

      const saveConfig = async () => {
        if (!config) return;
        const set = {};
        const unset = [];
        for (const field of config.fields) {
          const parsed = parseDraft(field, configDraft[field.key]);
          if (parsed.error) { setError(`${field.label}：${parsed.error}`); return; }
          const before = config.values[field.key];
          const same = parsed.blank
            ? (Array.isArray(before) ? before.length === 0 : before === '')
            : JSON.stringify(parsed.value) === JSON.stringify(before);
          if (same) continue;
          if (parsed.blank) unset.push(field.key);
          else set[field.key] = parsed.value;
        }
        if (Object.keys(set).length === 0 && unset.length === 0) { setNotice('插件配置没有改动'); return; }
        setBusy('config');
        setError('');
        setNotice('');
        try {
          const resp = await fetch('/dsh-mood-changes/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ set, unset }),
          });
          const body = await resp.json();
          if (!body.ok) throw new Error(body.error || '保存失败');
          setNotice('插件配置已保存，插件正在重载…');
          setTimeout(() => { loadAll(); }, 2500);
        } catch (e) {
          setError(String(e?.message || e));
        } finally {
          setBusy('');
        }
      };

      const saveTuningGroup = async (group) => {
        if (!tuning) return;
        const set = {};
        for (const field of tuning.fields.filter(f => f.group === group)) {
          const text = String(tuningDraft[field.path] ?? '').trim();
          if (text === '') { setError(`${field.label} 不能为空`); return; }
          const value = Number(text);
          if (!Number.isFinite(value)) { setError(`${field.label} 必须是数字`); return; }
          if (value !== Number(tuning.values[field.path])) set[field.path] = value;
        }
        if (Object.keys(set).length === 0) { setNotice('没有改动'); return; }
        setBusy('tuning');
        setError('');
        setNotice('');
        try {
          const resp = await fetch('/dsh-mood-changes/tuning', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ set }),
          });
          const body = await resp.json();
          if (!body.ok) throw new Error(body.error || '保存失败');
          setTuning(body);
          const td = {};
          for (const field of body.fields) td[field.path] = String(body.values[field.path] ?? '');
          setTuningDraft(td);
          setNotice('已保存，下一跳 tick 起生效');
        } catch (e) {
          setError(String(e?.message || e));
        } finally {
          setBusy('');
        }
      };

      const saveSection = (id) => {
        if (id === 'config') return saveConfig();
        return saveTuningGroup(TUNING_GROUP_BY_ID[id]);
      };

      const fieldsFor = (id, accent) => {
        if (id === 'config') {
          return config.fields.map(field => h(SettingsInput, {
            key: field.key,
            label: field.label,
            kind: field.kind,
            value: configDraft[field.key] ?? '',
            description: field.description,
            accent,
            onChange: (text) => setConfigDraft(prev => ({ ...prev, [field.key]: text })),
          }));
        }
        const group = TUNING_GROUP_BY_ID[id];
        return tuning.fields.filter(field => field.group === group).map(field => h(SettingsInput, {
          key: field.path,
          label: field.label,
          value: tuningDraft[field.path] ?? '',
          description: field.description,
          accent,
          onChange: (text) => setTuningDraft(prev => ({ ...prev, [field.path]: text })),
        }));
      };

      const active = SETTINGS_SECTIONS.find(section => section.id === view) || SETTINGS_SECTIONS[0];

      return h('div', { style: { padding: '4px 2px', fontSize: 14 } },
        error ? h('div', { style: { color: '#f87171', marginBottom: 8 } }, error) : null,
        !config || !tuning
          ? h('div', { style: { color: 'var(--dsw-alias-text-secondary, #9ca3af)' } }, '读取中…')
          : h('div', null,
              h('div', { style: { fontSize: 16, fontWeight: 600, marginBottom: 10 } }, '情绪插件'),
              h('div', {
                style: {
                  display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12,
                  borderBottom: '1px solid var(--dsw-alias-border, #4b5563)', paddingBottom: 8,
                },
              },
                ...SETTINGS_SECTIONS.map(section => h('button', {
                  key: section.id,
                  onClick: () => { setError(''); setNotice(''); setView(section.id); },
                  style: view === section.id
                    ? {
                        padding: '5px 12px', borderRadius: 999, cursor: 'pointer', fontFamily: 'inherit',
                        fontSize: 14, outline: 'none', fontWeight: 600,
                        border: `1px solid ${section.color}`,
                        background: `color-mix(in srgb, ${section.color} 12%, transparent)`,
                        color: section.color,
                      }
                    : {
                        padding: '5px 12px', borderRadius: 999, cursor: 'pointer', fontFamily: 'inherit',
                        fontSize: 14, outline: 'none',
                        border: '1px solid transparent', borderColor: 'transparent', background: 'transparent',
                        color: 'var(--dsw-alias-text-secondary, #9ca3af)',
                      },
                }, section.title)),
              ),
              h('div', { style: { paddingTop: 2, paddingBottom: 2 } },
                h('div', { style: { height: 3, borderRadius: 2, background: active.color, margin: '2px 0 10px' } }),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 } },
                  h('span', { style: { fontSize: 14, fontWeight: 600, color: active.color } }, active.title),
                  view === 'config' && config.editable === false
                    ? h('span', { style: { color: '#fbbf24', fontSize: 11 } }, '这个 profile 只能看不能改')
                    : null,
                ),
                ...fieldsFor(view, active.color),
                h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 } },
                  h('button', {
                    onClick: () => saveSection(view),
                    disabled: Boolean(busy),
                    style: { ...settingsButtonStyle, borderColor: active.color + '99', color: active.color },
                  }, busy ? '保存中…' : '保存'),
                  notice ? h('span', { style: { color: 'var(--dsw-alias-text-secondary, #9ca3af)' } }, notice) : null,
                ),
              ),
            ),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const timer = setInterval(fetchState, 30000);
        fetchState();
        ctx.effect(() => () => clearInterval(timer), 'dsh-mood-changes: poll');

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'dsh-mood-changes-pill', order: 25,
        }, MoodPill));

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'dsh-mood-changes-card', order: 100,
        }, MoodOverlay));

        ctx.inject(['slots'], (scoped) => {
          setTimeout(() => {
            const register = (slot, id, order) => {
              try {
                scoped.slots.inject(slot, () => scoped.slots.register({
                  name: slot, id, order, label: () => '情绪插件',
                }, MoodSettingsTab));
              } catch (error) {
                console?.debug?.(`dsh-mood-changes: ${slot} unavailable (${error?.message ?? error})`);
              }
            };
            register('settings.section', 'dsh-mood-changes', 29);
            register('settings.plugins.tab', 'dsh-mood-changes', 90);
          }, 0);
        });
      },
    };
  },
});
