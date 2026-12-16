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
      },
    };
  },
});
