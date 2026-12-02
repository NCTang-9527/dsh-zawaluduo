/**
 * THE WORLD · Client 半边（控制台）
 *
 * 分层：世界（内容）/ 角色 / 运行（服务）/ 设置（根目录、默认模型）。
 * 世界层只放世界内容；服务、模型、根目录都不进世界层。
 * 强调色取当前角色自己的颜色，只用于边框、圆点、下划线；文字一律用主题 ink。
 */
window.__ModuleLoader__.load({
    id: 'dsh-zawaluduo',
    factory(require) {
        const React = require('react');
        const h = React.createElement;

        const CSS = `
.zw{--ink:var(--dsw-alias-label-primary,#2a2620);--soft:var(--dsw-alias-label-tertiary,#8b8475);
--accent:#c49a52;--accent-soft:color-mix(in srgb,var(--accent) 14%,transparent);
--line:color-mix(in srgb,currentColor 13%,transparent);
--paper:color-mix(in srgb,currentColor 3.5%,transparent);
--glow:color-mix(in srgb,var(--accent) 22%,transparent);
--warn:var(--dsw-alias-state-error-primary,#c4553a);
--serif:"Noto Serif SC","Source Han Serif SC","Songti SC",STSong,SimSun,serif;
--ui:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
max-width:820px;margin:0 auto;display:flex;flex-direction:column;gap:18px;font:13px/1.65 var(--ui);color:var(--ink)}
.zw.zw-wide{max-width:1180px;padding:20px 22px 28px}
/* 主列页自己滚动：AppFrame 的 mainPanel 只给 flex:1，不滚也不给内边距；
   顶部留出 macOS/Windows 窗口 chrome 的净空。 */
.zw-studio-scroll{height:100%;overflow:auto;padding-top:var(--dsh-frame-top-clearance,0px);padding-bottom:24px}
.zw-wide .zw-text{min-height:420px}
.zw-studio-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--paper)}
.zw-chip{display:inline-flex;align-items:center;gap:6px;font:500 12.5px var(--ui);padding:5px 11px;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--soft);cursor:pointer}
.zw-chip[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft);color:var(--ink)}
.zw-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;align-items:start}
@media (max-width:900px){.zw-split{grid-template-columns:minmax(0,1fr)}}
.zw *{box-sizing:border-box}
.zw button{font:inherit;color:inherit}
.zw :focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:6px}
.zw-hero{position:relative;display:flex;flex-wrap:wrap;align-items:flex-end;gap:16px;padding:18px 20px 16px;border:1px solid var(--line);border-radius:14px;
background:radial-gradient(120% 140% at 100% 0%,var(--glow),transparent 55%),var(--paper)}
.zw-hero-main{min-width:0;flex:1 1 240px}
.zw-eyebrow{font:500 11px/1 var(--serif);letter-spacing:.22em;color:var(--soft);text-transform:uppercase}
.zw-title{font:600 22px/1.3 var(--serif);letter-spacing:.02em;margin:4px 0 0;overflow-wrap:anywhere}
.zw-state{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--soft);margin-top:6px;flex-wrap:wrap}
.zw-dot{width:8px;height:8px;border-radius:50%;background:var(--soft);opacity:.55;display:inline-block;flex:none}
.zw-dot.on{background:var(--accent);opacity:1}
.zw-dot.busy{animation:zw-breathe 2.6s ease-in-out infinite}
@keyframes zw-breathe{0%,100%{box-shadow:0 0 0 0 var(--glow)}50%{box-shadow:0 0 0 7px transparent}}
@media (prefers-reduced-motion:reduce){.zw *{animation:none!important;transition:none!important}}
.zw-power{flex:none;font:600 13px var(--ui);letter-spacing:.06em;padding:9px 20px;border-radius:999px;border:1px solid var(--accent);
background:var(--accent);color:var(--on-accent,#fffaf0);cursor:pointer;box-shadow:0 6px 18px -8px var(--accent);transition:transform .15s,box-shadow .2s}
.zw-power:hover{transform:translateY(-1px)}
.zw-power.ghost{background:transparent;color:var(--ink);border-color:var(--line);box-shadow:none}
.zw-power:disabled{opacity:.5;cursor:default;transform:none}
.zw-tabs{display:flex;flex-wrap:wrap;gap:2px;border-bottom:1px solid var(--line);padding:0 4px}
.zw-tab{position:relative;font:500 13px var(--ui);padding:8px 14px 10px;background:none;border:0;color:var(--soft);cursor:pointer}
.zw-tab:after{content:"";position:absolute;left:50%;right:50%;bottom:-1px;height:2px;background:var(--accent);transition:left .25s,right .25s}
.zw-tab[aria-selected="true"]{color:var(--ink)}
.zw-tab[aria-selected="true"]:after{left:12px;right:12px}
.zw-pane{display:flex;flex-direction:column;gap:14px}
.zw-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.zw-card{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:var(--paper);display:flex;flex-direction:column;gap:8px;min-width:0}
.zw-label{font:500 12px var(--ui);letter-spacing:.08em;color:var(--soft);display:flex;align-items:center;gap:8px}
.zw-label:before{content:"";width:14px;height:1px;background:var(--accent);flex:none}
.zw-kv{display:flex;justify-content:space-between;gap:10px;font-size:12.5px}
.zw-kv span:first-child{color:var(--soft)}
.zw-empty{border:1px dashed var(--line);border-radius:12px;padding:26px 20px;text-align:center;color:var(--soft)}
.zw-empty h3{font:600 18px var(--serif);color:var(--ink);margin:0 0 6px}
.zw-steps{list-style:none;padding:0;margin:16px auto 0;display:flex;flex-direction:column;gap:9px;text-align:left;max-width:430px}
.zw-steps li{display:flex;gap:10px;align-items:flex-start;font-size:12.5px}
.zw-step-no{flex:none;width:20px;height:20px;border-radius:50%;border:1px solid var(--accent);color:var(--ink);font:600 11px/18px var(--ui);text-align:center}
.zw-btn{font:500 12.5px var(--ui);padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--ink);cursor:pointer}
.zw-btn:hover{border-color:var(--accent);background:var(--accent-soft)}
.zw-btn.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent,#fffaf0)}
.zw-btn.primary:hover{background:color-mix(in srgb,var(--accent) 88%,#000)}
.zw-btn.danger{color:var(--warn);border-color:color-mix(in srgb,var(--warn) 50%,transparent)}
.zw-btn.danger:hover{background:color-mix(in srgb,var(--warn) 12%,transparent)}
.zw-btn:disabled{opacity:.45;cursor:default;transform:none;background:transparent}
.zw-btn.primary:disabled{background:var(--accent)}
.zw-input{width:100%;font:inherit;font-size:13px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--ink)}
.zw-text{width:100%;min-height:240px;resize:vertical;font:inherit;font-size:13px;line-height:1.75;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--ink)}
.zw-meta{color:var(--soft);font-size:12px}
.zw-error{color:var(--warn);font-size:12.5px}
.zw-pre{white-space:pre-wrap;word-break:break-word;font:inherit;margin:0}
.zw-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}
.zw-photos img{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:10px;border:1px solid var(--line);display:block}
.zw-thumb{border:0;padding:0;background:none;cursor:zoom-in;border-radius:10px}
.zw-post{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:6px}
.zw-row{display:flex;justify-content:space-between;gap:12px;align-items:baseline;min-width:0}
.zw-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.zw-list{display:flex;flex-direction:column;gap:8px}
.zw-item{display:block;width:100%;text-align:left;border:1px solid var(--line);border-radius:10px;padding:10px 12px;cursor:pointer;background:transparent}
.zw-item:hover{border-color:var(--accent);background:var(--accent-soft)}
.zw-item.plain{cursor:default}
.zw-item.plain:hover{border-color:var(--line);background:transparent}
.zw-overlay{position:fixed;inset:0;z-index:1000;background:rgba(15,18,24,.42);display:flex;align-items:center;justify-content:center;padding:24px}
.zw-modal{background:var(--dsw-alias-bg-base,#fff);color:var(--ink);border:1px solid var(--line);border-radius:14px;width:640px;max-width:100%;max-height:82vh;
display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.28)}
.zw-modal-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line);font:600 14px var(--ui);min-width:0}
.zw-modal-head .zw-title-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.zw-modal-body{flex:1;overflow:auto;padding:8px 10px}
.zw-folder{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;cursor:pointer;font-size:13px;background:none;border:0;width:100%;text-align:left}
.zw-folder:hover{background:var(--accent-soft)}
.zw-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.zw-spacer{margin-left:auto}
.zw-token{font:12px/1.5 ui-monospace,Consolas,monospace;word-break:break-all;background:var(--paper);padding:6px 8px;border-radius:8px;border:1px solid var(--line);flex:1 1 220px}
`;

        let confirmHost = null;
        /** apply 拿到的客户端 ctx；设置页要它取 layout 服务跳工作室。 */
        let ctxRef = null;
        /** 主列页的 key，必须和 `slots.register({ name: 'main', key })` 一致。 */
        const STUDIO_PANEL_ID = 'zawaluduo-studio';

        function askConfirm(options) {
            if (!confirmHost)
                return Promise.resolve(false);
            return confirmHost(options);
        }

        function api(path, params, options) {
            const query = Object.entries(params || {})
                .filter(([, v]) => v !== undefined && v !== null && v !== '')
                .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
                .join('&');
            const url = `/dsh-zawaluduo${path}${query ? '?' + query : ''}`;
            return fetch(url, { headers: { accept: 'application/json' }, ...(options || {}) }).then(async (res) => {
                let body = null;
                try {
                    body = await res.json();
                }
                catch { /* 没有 JSON 就只报状态码 */ }
                if (!res.ok) {
                    const reason = body && (body.message || body.error);
                    throw new Error(reason ? String(reason) : 'HTTP ' + res.status);
                }
                return body;
            });
        }

        function post(path, body) {
            return api(path, {}, {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify(body || {}),
            });
        }

        function fmt(iso) {
            if (!iso) return '—';
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return String(iso);
            const p = (n) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
        }

        function fmtBytes(n) {
            if (!Number.isFinite(n)) return '—';
            if (n < 1024) return `${n} B`;
            if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
            return `${(n / 1024 / 1024).toFixed(1)} MB`;
        }

        const SESSION_REASONS = {
            missing: '还没有会话',
            'workspace-mismatch': '会话的工作区对不上',
            unresolved: 'DSH 里找不到这个会话',
            'no-cwd': '会话没有工作目录',
        };
        function sessionReason(code) {
            if (!code) return '未知原因';
            return SESSION_REASONS[code] || String(code);
        }

        function sessionText(session) {
            if (!session) return '读取中…';
            if (!session.id) return '还没有会话';
            if (session.running) return '运行中';
            if (session.valid) return '已关联会话';
            return `会话失效：${sessionReason(session.reason)}`;
        }

        /** 在给定底色上选一个能读的文字色（用于强调色按钮） */
        function inkOn(hex) {
            const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
            if (!m) return '#fffaf0';
            const n = parseInt(m[1], 16);
            const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
            const lin = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
            const lum = 0.2126 * lin(ch[0]) + 0.7152 * lin(ch[1]) + 0.0722 * lin(ch[2]);
            return lum > 0.18 ? '#171512' : '#fffaf0';
        }

        /**
         * 角色工作室的共享目标：设置里的「THE WORLD」和侧栏的「角色工作室」
         * 是两个插槽、两棵 React 树，靠这份模块级状态对接——
         * 设置里点某个角色的「提示词」，把 world/agent/tab 写进这里再切主列。
         */
        const studioTarget = (() => {
            let state = { world: '', agent: '', tab: 'who' };
            const listeners = new Set();
            return {
                get: () => state,
                open(next) {
                    state = { ...state, ...next };
                    for (const listener of listeners)
                        listener(state);
                },
                subscribe(listener) {
                    listeners.add(listener);
                    return () => { listeners.delete(listener); };
                },
            };
        })();

        function Modal({ title, onClose, children, width }) {
            const ref = React.useRef(null);
            React.useEffect(() => {
                const onKey = (e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        onClose();
                        return;
                    }
                    if (e.key !== 'Tab' || !ref.current) return;
                    const nodes = [...ref.current.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
                        .filter((el) => !el.disabled);
                    if (!nodes.length) return;
                    const first = nodes[0];
                    const last = nodes[nodes.length - 1];
                    if (e.shiftKey && document.activeElement === first) {
                        e.preventDefault();
                        last.focus();
                    }
                    else if (!e.shiftKey && document.activeElement === last) {
                        e.preventDefault();
                        first.focus();
                    }
                };
                document.addEventListener('keydown', onKey, true);
                const timer = setTimeout(() => {
                    const el = ref.current && ref.current.querySelector('button,input,textarea,select');
                    if (el) el.focus();
                }, 40);
                return () => {
                    document.removeEventListener('keydown', onKey, true);
                    clearTimeout(timer);
                };
            }, [onClose]);
            return h('div', { className: 'zw-overlay', onClick: onClose },
                h('div', {
                    className: 'zw-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
                    ref, style: width ? { width } : undefined, onClick: (e) => e.stopPropagation(),
                },
                    h('div', { className: 'zw-modal-head' },
                        h('span', { className: 'zw-title-text' }, title),
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: onClose, 'aria-label': '关闭' }, '✕')),
                    children));
        }

        function Banner({ tone, text, onDismiss }) {
            const isError = tone === 'error';
            return h('div', { className: 'zw-card', role: isError ? 'alert' : 'status', 'aria-live': isError ? 'assertive' : 'polite' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: isError ? 'zw-error' : 'zw-meta' }, text),
                    h('span', { className: 'zw-spacer' }),
                    h('button', { className: 'zw-btn', onClick: onDismiss }, '知道了')));
        }

        function TokenView({ token }) {
            const [copied, setCopied] = React.useState(false);
            const copy = async () => {
                try {
                    await navigator.clipboard.writeText(token);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                }
                catch {
                    setCopied(false);
                }
            };
            return h('div', { className: 'zw-bar', style: { marginTop: 4 } },
                h('code', { className: 'zw-token' }, token),
                h('button', { className: 'zw-btn', onClick: copy }, copied ? '已复制' : '复制'));
        }

        function Kv({ k, v }) {
            return h('div', { className: 'zw-kv' }, h('span', null, k), h('span', null, String(v ?? '—')));
        }

        function Editor({ world, scope, agent, file, onSaved }) {
            const [state, setState] = React.useState({ loading: true, text: '' });
            const [dirty, setDirty] = React.useState(false);
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');

            React.useEffect(() => {
                let alive = true;
                setState({ loading: true, text: '' });
                setDirty(false);
                setError('');
                api('/file', { world, scope, agent, path: file.path }).then(
                    (json) => { if (alive) setState({ loading: false, text: json.text || '' }); },
                    (e) => { if (alive) { setState({ loading: false, text: '' }); setError(String(e.message || e)); } },
                );
                return () => { alive = false; };
            }, [world, scope, agent, file.path]);

            const save = async () => {
                setBusy(true); setError('');
                try {
                    await api('/file', { world, scope, agent, path: file.path }, {
                        method: 'PUT',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ text: state.text }),
                    });
                    setDirty(false);
                    onSaved && onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: 'zw-meta' }, file.path),
                    h('span', { className: 'zw-meta' }, `${state.text.length} 字符`),
                    h('span', { className: 'zw-spacer' }),
                    dirty ? h('span', { className: 'zw-meta' }, '未保存') : null,
                    h('button', { className: 'zw-btn primary', onClick: save, disabled: busy || !dirty }, busy ? '保存中…' : '保存')),
                h('textarea', {
                    className: 'zw-text',
                    value: state.text,
                    spellCheck: false,
                    'aria-label': file.path,
                    onChange: (e) => { setState({ loading: false, text: e.target.value }); setDirty(true); },
                }),
                error ? h('p', { className: 'zw-error' }, error) : null);
        }

        function FileList({ files, onOpen, empty }) {
            if (!files.length) return h('p', { className: 'zw-meta' }, empty);
            return h('div', { className: 'zw-list' }, files.map((f) => h('button', {
                key: f.path, type: 'button', className: 'zw-item', onClick: () => onOpen(f),
            },
                h('div', { className: 'zw-row' },
                    h('span', null, f.label || f.path),
                    h('span', { className: 'zw-meta' }, f.bytes === undefined || f.bytes === '' ? '' : fmtBytes(f.bytes))))));
        }

        function Album({ photos, world, scope, agent }) {
            const [open, setOpen] = React.useState(null);
            if (!photos.length) return h('p', { className: 'zw-meta' }, '还没有图片。');
            const href = (p) => `/dsh-zawaluduo/photo?world=${encodeURIComponent(world)}&scope=${scope}${agent ? '&agent=' + encodeURIComponent(agent) : ''}&path=${encodeURIComponent(p.rel)}`;
            return h(React.Fragment, null,
                h('div', { className: 'zw-photos' }, photos.map((p) => h('button', {
                    key: p.rel, type: 'button', className: 'zw-thumb', onClick: () => setOpen(p), title: p.name, 'aria-label': p.name,
                }, h('img', { src: href(p), alt: p.name, loading: 'lazy' })))),
                open
                    ? h(Modal, { title: open.name, onClose: () => setOpen(null), width: 'min(920px, 96vw)' },
                        h('div', { className: 'zw-modal-body', style: { padding: 16, textAlign: 'center' } },
                            h('img', {
                                src: href(open), alt: open.name,
                                style: { maxWidth: '100%', maxHeight: '68vh', borderRadius: 10, border: '1px solid var(--line)' },
                            }),
                            h('div', { className: 'zw-meta', style: { marginTop: 8 } }, `${open.rel} · ${fmtBytes(open.size)}`)))
                    : null);
        }

        function AlbumPane({ world, scope, agent }) {
            const [state, setState] = React.useState({ loading: true, photos: [], error: '' });
            React.useEffect(() => {
                let alive = true;
                setState({ loading: true, photos: [], error: '' });
                api('/album', { world, scope, agent }).then(
                    (json) => { if (alive) setState({ loading: false, photos: json.photos || [], error: '' }); },
                    (e) => { if (alive) setState({ loading: false, photos: [], error: String(e.message || e) }); },
                );
                return () => { alive = false; };
            }, [world, scope, agent]);
            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');
            if (state.error) return h('p', { className: 'zw-error' }, state.error);
            return h(Album, { photos: state.photos, world, scope, agent });
        }

        function Timeline({ world, agent, posts, onChanged }) {
            const [draft, setDraft] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');

            const submit = async () => {
                const text = draft.trim();
                if (!text || busy) return;
                setBusy(true); setError('');
                try {
                    const json = await post('/posts', { world, agent, text });
                    setDraft('');
                    onChanged(json.posts);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            const remove = async (index) => {
                const ok = await askConfirm({
                    title: '删除说说',
                    message: '删掉这条说说？删除后不可恢复。',
                    confirmLabel: '删除',
                    danger: true,
                });
                if (!ok) return;
                try {
                    const json = await api('/posts/' + index, { world, agent }, { method: 'DELETE' });
                    onChanged(json.posts);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-card' },
                    h('textarea', {
                        className: 'zw-text', style: { minHeight: 72 },
                        placeholder: '替她写一条说说。',
                        'aria-label': '说说正文',
                        value: draft, maxLength: 4000,
                        onChange: (e) => setDraft(e.target.value),
                    }),
                    h('div', { className: 'zw-bar' },
                        h('span', { className: 'zw-meta' }, `${draft.length} / 4000`),
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !draft.trim() }, busy ? '发布中…' : '发布'))),
                error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                posts.length === 0
                    ? h('p', { className: 'zw-meta' }, '还没有说说。')
                    : h('div', { className: 'zw-list' }, posts.map((item) => h('div', { key: item.index, className: 'zw-post' },
                        h('p', { className: 'zw-pre' }, item.text),
                        h('div', { className: 'zw-row' },
                            h('span', { className: 'zw-meta' }, fmt(item.at) + (item.source ? ` · ${item.source}` : '')),
                            h('button', { className: 'zw-btn danger', onClick: () => remove(item.index) }, '删除'))))));
        }

        function AgentModel({ world, agent, models, meta, onSaved }) {
            const initial = meta && meta.model ? meta.model.provider + '::' + meta.model.model : '';
            const [choice, setChoice] = React.useState(initial);
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            React.useEffect(() => { setChoice(initial); }, [initial]);
            const save = async () => {
                const [provider, model] = choice.split('::');
                if (!provider || !model || busy) return;
                setBusy(true); setError('');
                try {
                    await post('/agent-model', { world, agent, provider, model });
                    onSaved && onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-meta', style: { wordBreak: 'break-all' } },
                    meta && meta.model ? `当前：${meta.model.provider} / ${meta.model.model}` : '当前：跟随世界默认'),
                h('div', { className: 'zw-bar' },
                    h('select', { className: 'zw-input', style: { flex: '1 1 180px' }, value: choice, 'aria-label': '角色模型', onChange: (e) => setChoice(e.target.value) },
                        h('option', { value: '' }, '跟随世界默认'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                    h('button', { className: 'zw-btn', onClick: save, disabled: busy || !choice }, busy ? '保存中…' : '保存')),
                error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null);
        }

        function DirBrowser({ onPick, onClose }) {
            const [data, setData] = React.useState(null);
            const [pathInput, setPathInput] = React.useState('');
            const [error, setError] = React.useState('');
            const [showHidden, setShowHidden] = React.useState(true);
            const [creating, setCreating] = React.useState(false);
            const [newName, setNewName] = React.useState('');
            const [busy, setBusy] = React.useState(false);

            const load = async (target, hidden) => {
                const useHidden = hidden === undefined ? showHidden : hidden;
                setError('');
                try {
                    const params = { hidden: useHidden ? '1' : '0' };
                    if (target) params.path = target;
                    const json = await api('/browse', params);
                    setData(json);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };
            React.useEffect(() => { load('', true); }, []);
            React.useEffect(() => { if (data) setPathInput(data.path || ''); }, [data]);

            const joinPath = (base, name) => {
                if (!base) return name;
                const sep = base.includes('\\') ? '\\' : '/';
                return base.endsWith(sep) ? base + name : base + sep + name;
            };

            const createFolder = async () => {
                const name = newName.trim();
                if (!name || busy || !data) return;
                setBusy(true);
                try {
                    const json = await post('/browse/mkdir', { path: data.path, name });
                    setCreating(false); setNewName('');
                    await load(json.path);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h(Modal, { title: '选择文件夹', onClose, width: 680 },
                h('div', { className: 'zw-bar', style: { padding: '10px 16px', borderBottom: '1px solid var(--line)' } },
                    h('button', { className: 'zw-btn', onClick: () => data && data.parent && load(data.parent), disabled: !data || !data.parent }, '↑ 上一级'),
                    h('input', {
                        className: 'zw-input', style: { flex: 1 }, value: pathInput, 'aria-label': '路径',
                        onChange: (e) => setPathInput(e.target.value),
                        onKeyDown: (e) => { if (e.key === 'Enter') load(pathInput); },
                    })),
                h('div', { className: 'zw-bar', style: { padding: '8px 16px', borderBottom: '1px solid var(--line)' } },
                    ((data && data.drives) || []).map((d) => h('button', { key: d, className: 'zw-btn', onClick: () => load(d) }, d)),
                    data && data.home ? h('button', { className: 'zw-btn', onClick: () => load(data.home) }, '主目录') : null,
                    h('label', { className: 'zw-meta', style: { marginLeft: 'auto', display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' } },
                        h('input', { type: 'checkbox', checked: showHidden, onChange: (e) => { const v = e.target.checked; setShowHidden(v); load(data && data.path, v); } }),
                        '显示隐藏')),
                h('div', { className: 'zw-modal-body' },
                    error ? h('p', { className: 'zw-error', style: { padding: '6px 8px' } }, error) : null,
                    ((data && data.entries) || []).map((name) => h('button', {
                        key: name, type: 'button', className: 'zw-folder',
                        style: { opacity: name.startsWith('.') ? 0.62 : 1 },
                        onClick: () => load(joinPath(data.path, name)),
                    }, h('span', { className: 'zw-dot' }), name))),
                h('div', { className: 'zw-bar', style: { padding: '10px 16px', borderTop: '1px solid var(--line)' } },
                    creating
                        ? h(React.Fragment, null,
                            h('input', {
                                className: 'zw-input', style: { flex: 1 }, autoFocus: true, placeholder: '新文件夹的名字',
                                value: newName,
                                onChange: (e) => setNewName(e.target.value),
                                onKeyDown: (e) => { if (e.key === 'Enter') createFolder(); if (e.key === 'Escape') setCreating(false); },
                            }),
                            h('button', { className: 'zw-btn primary', onClick: createFolder, disabled: busy || !newName.trim() }, busy ? '创建中…' : '创建'),
                            h('button', { className: 'zw-btn', onClick: () => { setCreating(false); setNewName(''); } }, '取消'))
                        : h(React.Fragment, null,
                            h('button', { className: 'zw-btn', onClick: () => setCreating(true), disabled: !data }, '＋ 新建文件夹'),
                            h('span', { className: 'zw-spacer' }),
                            h('button', { className: 'zw-btn', onClick: onClose }, '取消'),
                            h('button', { className: 'zw-btn primary', onClick: () => data && onPick(data.path), disabled: !data }, '用这个目录'))));
        }

        function Setup({ onDone, onCancel }) {
            const [root, setRoot] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [browsing, setBrowsing] = React.useState(false);
            const [models, setModels] = React.useState([]);
            const [selected, setSelected] = React.useState('');

            React.useEffect(() => {
                api('/config').then((c) => {
                    setRoot(c.root || c.suggestion || '');
                    if (c.model) setSelected(c.model.provider + '::' + c.model.model);
                }, () => {});
                api('/models').then((m) => setModels(m.models || []), () => {});
            }, []);

            const submit = async () => {
                if (!root.trim() || busy) return;
                setBusy(true); setError('');
                try {
                    const [provider, model] = selected.split('::');
                    await post('/config', { root: root.trim(), ...(provider && model ? { model: { provider, model } } : {}) });
                    onDone();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw' },
                h('style', null, CSS),
                onCancel ? h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onCancel }, '← 返回')) : null,
                h('div', { className: 'zw-hero' },
                    h('div', { className: 'zw-hero-main' },
                        h('div', { className: 'zw-eyebrow' }, 'THE WORLD'),
                        h('h2', { className: 'zw-title' }, '先指定世界根目录'),
                        h('div', { className: 'zw-state' }, h('span', { className: 'zw-dot' }), '目录之外的路径一律不碰'))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '根目录'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, value: root, placeholder: '点「浏览…」选一个文件夹', 'aria-label': '根目录', onChange: (e) => setRoot(e.target.value) }),
                        h('button', { className: 'zw-btn', onClick: () => setBrowsing(true) }, '浏览…')),
                    h('div', { className: 'zw-label' }, '默认模型'),
                    h('select', { className: 'zw-input', 'aria-label': '默认模型', value: selected, onChange: (e) => setSelected(e.target.value) },
                        h('option', { value: '' }, '跟随部署默认（可能不可用）'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !root.trim() }, busy ? '创建中…' : '使用这个目录'),
                        h('span', { className: 'zw-meta' }, '目录不存在会自动创建')),
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null),
                browsing ? h(DirBrowser, { onPick: (p) => { setRoot(p); setBrowsing(false); }, onClose: () => setBrowsing(false) }) : null);
        }

        function CreateWorld({ onDone, onCancel }) {
            const [id, setId] = React.useState('default');
            const [name, setName] = React.useState('我的世界');
            const [agentId, setAgentId] = React.useState('');
            const [agentName, setAgentName] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [result, setResult] = React.useState(null);

            const submit = async () => {
                if (!id.trim() || busy) return;
                setBusy(true); setError('');
                try {
                    const json = await post('/worlds', {
                        id: id.trim(), name: name.trim() || id.trim(),
                        agentId: agentId.trim(), agentName: agentName.trim(),
                    });
                    setResult(json);
                    onDone && onDone(json && json.world ? json.world.id : id.trim());
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw' },
                h('style', null, CSS),
                h('div', { className: 'zw-bar' }, onCancel ? h('button', { className: 'zw-btn', onClick: onCancel }, '← 返回') : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '新建世界'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '世界 id', 'aria-label': '世界 id', value: id, onChange: (e) => setId(e.target.value) }),
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '显示名', 'aria-label': '世界显示名', value: name, onChange: (e) => setName(e.target.value) })),
                    h('div', { className: 'zw-meta' }, '顺便建第一个角色（可留空）'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '角色 id', 'aria-label': '角色 id', value: agentId, onChange: (e) => setAgentId(e.target.value) }),
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '角色名', 'aria-label': '角色名', value: agentName, onChange: (e) => setAgentName(e.target.value) })),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建世界')),
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                    result && result.agent
                        ? h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-meta' }, `角色 ${result.agent.name} 已建好。token 只显示这一次，关掉就找不回来了：`),
                            h(TokenView, { token: result.agent.token }))
                        : null,
                    result && result.agent && result.agent.sessionError ? h('p', { className: 'zw-error' }, '会话没建成：' + result.agent.sessionError) : null,
                    result && result.agent && result.agent.wakeError ? h('p', { className: 'zw-error' }, '唤醒失败：' + result.agent.wakeError) : null));
        }

        function NewAgent({ world, models, onCreated }) {
            const [id, setId] = React.useState('');
            const [name, setName] = React.useState('');
            const [modelChoice, setModelChoice] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [result, setResult] = React.useState(null);

            const submit = async () => {
                if (!id.trim() || busy) return;
                setBusy(true); setError('');
                try {
                    const [provider, model] = modelChoice.split('::');
                    const json = await post('/agents', {
                        world, id: id.trim(), name: name.trim() || id.trim(),
                        ...(provider && model ? { model: { provider, model } } : {}),
                    });
                    setResult(json);
                    setId(''); setName('');
                    onCreated && onCreated();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '新建角色'),
                h('div', { className: 'zw-bar' },
                    h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: 'id（小写字母/数字/-）', 'aria-label': '角色 id', value: id, onChange: (e) => setId(e.target.value) }),
                    h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '显示名', 'aria-label': '角色显示名', value: name, onChange: (e) => setName(e.target.value) })),
                h('select', { className: 'zw-input', 'aria-label': '角色模型', value: modelChoice, onChange: (e) => setModelChoice(e.target.value) },
                    h('option', { value: '' }, '模型：跟随世界默认'),
                    models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                h('div', { className: 'zw-bar' },
                    h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建')),
                error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                result ? h('div', null,
                    h('p', { className: 'zw-meta', style: { margin: '4px 0' } }, `已创建 ${result.agent.name}。token 只显示这一次：`),
                    h(TokenView, { token: result.token })) : null,
                result && result.sessionError ? h('p', { className: 'zw-error' }, '会话没建成：' + result.sessionError) : null,
                result && result.wakeError ? h('p', { className: 'zw-error' }, '唤醒失败：' + result.wakeError) : null);
        }

        function ModalFile({ world, scope, agent, path, readOnly, onClose }) {
            const [text, setText] = React.useState(null);
            const [error, setError] = React.useState('');
            React.useEffect(() => {
                api('/file', { world, scope, agent, path }).then(
                    (json) => setText(json.text || ''),
                    (e) => setError(String(e.message || e)),
                );
            }, [world, scope, agent, path]);
            return h(Modal, { title: path, onClose },
                h('div', { className: 'zw-modal-body', style: { padding: 16 } },
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                    readOnly
                        ? (text === null ? h('p', { className: 'zw-meta' }, '读取中…') : h('p', { className: 'zw-pre' }, text))
                        : h(Editor, { world, scope, agent, file: { path, name: path } })));
        }

        function PersonaForm({ world, agent }) {
            const [state, setState] = React.useState({ loading: true, fields: {}, layers: [] });
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [savedAt, setSavedAt] = React.useState('');
            const [preview, setPreview] = React.useState(false);
            const [rendered, setRendered] = React.useState('');

            React.useEffect(() => {
                let alive = true;
                api('/persona', { world, agent }).then(
                    (json) => { if (alive) setState({ loading: false, fields: json.fields || {}, layers: json.layers || [] }); },
                    (e) => { if (alive) { setState({ loading: false, fields: {}, layers: [] }); setError(String(e.message || e)); } },
                );
                return () => { alive = false; };
            }, [world, agent]);

            const setField = (key, value) => {
                setState((s) => ({ ...s, fields: { ...s.fields, [key]: value } }));
                setSavedAt('');
            };

            const save = async () => {
                setBusy(true); setError('');
                try {
                    const json = await post('/persona', { world, agent, fields: state.fields });
                    setRendered(json.text || '');
                    setSavedAt(new Date().toLocaleTimeString());
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            const showPreview = async () => {
                if (preview) {
                    setPreview(false);
                    return;
                }
                try {
                    const json = await api('/persona', { world, agent });
                    setRendered(json.text || '');
                    setPreview(true);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: 'zw-meta' }, '分层人设：存 persona.json，渲染成 persona.md，注入系统提示'),
                    h('span', { className: 'zw-spacer' }),
                    savedAt ? h('span', { className: 'zw-meta' }, '已保存 ' + savedAt) : null,
                    h('button', { className: 'zw-btn', onClick: showPreview, 'aria-expanded': preview }, preview ? '收起预览' : '预览渲染结果'),
                    h('button', { className: 'zw-btn primary', onClick: save, disabled: busy }, busy ? '保存中…' : '保存')),
                error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                preview
                    ? h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '她读到的'),
                        h('p', { className: 'zw-pre' }, rendered || '（空）'))
                    : null,
                state.layers.map((layer) => h('div', { key: layer.key, className: 'zw-card' },
                    h('div', { className: 'zw-label' }, layer.key),
                    h('div', { className: 'zw-meta' }, layer.hint),
                    layer.rows === 1
                        ? h('input', {
                            className: 'zw-input',
                            'aria-label': layer.key,
                            value: state.fields[layer.key] || '',
                            onChange: (e) => setField(layer.key, e.target.value),
                        })
                        : h('textarea', {
                            className: 'zw-text',
                            'aria-label': layer.key,
                            style: { minHeight: 22 + layer.rows * 22 },
                            value: state.fields[layer.key] || '',
                            spellCheck: false,
                            onChange: (e) => setField(layer.key, e.target.value),
                        }))));
        }

        function AgentView({ world, agent, agentData, models, tab, onRefresh, setNotice, onOpenFile, onDelete, onOpenStudio }) {
            const [diaryText, setDiaryText] = React.useState(null);
            React.useEffect(() => { setDiaryText(null); }, [tab, agent]);

            if (!agentData) return h('p', { className: 'zw-meta' }, '读取中…');

            if (tab === 'overview') {
                const session = agentData.session;
                const files = (agentData.files || []).filter((f) => f.group !== 'identity');
                return h('div', { className: 'zw-pane' },
                    h('div', { className: 'zw-grid' },
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '角色'),
                            h(Kv, { k: '名字', v: agentData.meta.name || agent }),
                            h(Kv, { k: 'id', v: agent }),
                            h(Kv, { k: '创建于', v: fmt(agentData.meta.createdAt) }),
                            h(Kv, { k: '会话', v: sessionText(session) })),
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '内容'),
                            h(Kv, { k: '说说', v: (agentData.posts || []).length }),
                            h(Kv, { k: '日记', v: (agentData.diary || []).length }),
                            h(Kv, { k: '笔记 & 投稿', v: files.length }))),
                    onOpenStudio
                        ? h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '编辑她的内容'),
                            h('div', { className: 'zw-meta' }, '人设、提示词、日记、相册、说说、笔记都在「角色工作室」里改；这里只管会话与模型。'),
                            h('div', { className: 'zw-bar' },
                                [['who', '她是谁'], ['prompt', '提示词'], ['diary', '记录'], ['album', '相册'], ['posts', '说说'], ['files', '笔记']].map(([key, label]) => h('button', {
                                    key,
                                    className: 'zw-btn',
                                    onClick: () => onOpenStudio(key),
                                }, label)),
                                h('span', { className: 'zw-spacer' }),
                                h('button', { className: 'zw-btn primary', onClick: () => onOpenStudio('who') }, '打开工作室 →')))
                        : null,
                    h(WorldStateLine, { world, agent }),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '模型'),
                        h(AgentModel, { world, agent, models, meta: agentData.meta, onSaved: onRefresh })),
                    agentData.meta.wakeError ? h('p', { className: 'zw-error', role: 'alert' }, '上次唤醒失败：' + agentData.meta.wakeError) : null,
                    session && session.valid
                        ? null
                        : h('div', { className: 'zw-empty' },
                            h('h3', null, '她还没有住进来'),
                            h('div', null, '点右上角的「唤醒」'),
                            h('ol', { className: 'zw-steps' },
                                h('li', null, h('span', { className: 'zw-step-no' }, '1'), '建会话，并挂进她的工作区'),
                                h('li', null, h('span', { className: 'zw-step-no' }, '2'), '她会在会话里第一次开口'),
                                h('li', null, h('span', { className: 'zw-step-no' }, '3'), '之后在「她是谁」里补全人设'))),
                    onDelete
                        ? h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '删除'),
                            h('div', { className: 'zw-meta' }, '家目录会移到 trash（可恢复），token 会被删掉；DSH 里的会话记录不动。'),
                            h('div', { className: 'zw-bar' },
                                h('button', { className: 'zw-btn danger', onClick: () => onDelete(agent) }, '删除角色')))
                        : null);
            }

            if (tab === 'who') {
                return h(PersonaForm, { world, agent });
            }

            if (tab === 'prompt') {
                return h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '提示词'),
                    h('div', { className: 'zw-meta' }, '她自己的视角：规则、地名、人物——会写进系统提示'),
                    h(Editor, { world, scope: 'agent', agent, file: { path: 'prompt.md', name: 'prompt.md' } }));
            }

            if (tab === 'diary') {
                if (diaryText) {
                    return h('div', { className: 'zw-pane' },
                        h('div', { className: 'zw-bar' },
                            h('button', { className: 'zw-btn', onClick: () => setDiaryText(null) }, '← 返回'),
                            h('span', { className: 'zw-meta' }, diaryText.date)),
                        h('p', { className: 'zw-pre', style: { border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px' } }, diaryText.text));
                }
                return h(FileList, {
                    files: (agentData.diary || []).map((d) => ({ path: d.date, date: d.date, bytes: d.bytes })),
                    empty: '还没有日记。',
                    onOpen: async (f) => {
                        try {
                            const json = await api('/diary', { world, agent, date: f.date });
                            setDiaryText({ date: f.date, text: json.text });
                        }
                        catch (e) { setNotice(String(e.message || e)); }
                    },
                });
            }

            if (tab === 'album') return h(AlbumPane, { world, scope: 'agent', agent });

            if (tab === 'posts') {
                return h(Timeline, {
                    world, agent, posts: agentData.posts || [],
                    onChanged: (posts) => onRefresh({ posts }),
                });
            }

            return h(FileList, {
                files: (agentData.files || []).filter((f) => f.group !== 'identity'),
                empty: '没有笔记或投稿。',
                onOpen: (f) => onOpenFile({ scope: 'agent', agent, path: f.path }),
            });
        }

        function serviceStatusText(svc) {
            if (!svc.available)
                return '不可用';
            if (svc.status === 'running')
                return '运行中';
            if (svc.status === 'starting')
                return '启动中';
            if (svc.status === 'external')
                return '外部运行';
            if (svc.status === 'occupied')
                return '端口被占';
            if (svc.status === 'failed')
                return '启动失败';
            return '已停止';
        }

        function ServiceList({ services, busy, onAction }) {
            const list = services || [];
            if (!list.length)
                return h('p', { className: 'zw-meta' }, '没有检测到服务。');
            const running = list.filter((svc) => svc.running).length;
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '服务'),
                h('div', { className: 'zw-list' }, list.map((svc) => h('div', { key: svc.id, className: 'zw-item plain' },
                    h('div', { className: 'zw-row' },
                        h('span', null,
                            h('span', { className: 'zw-dot' + (svc.running ? ' on' : '') }),
                            ' ',
                            svc.name,
                            svc.port ? h('span', { className: 'zw-meta' }, ` :${svc.port}`) : null,
                            svc.enabled ? null : h('span', { className: 'zw-meta' }, ' · 不随世界启停')),
                        h('span', { className: 'zw-actions' },
                            h('span', { className: 'zw-meta' }, serviceStatusText(svc)),
                            h('button', {
                                className: 'zw-btn',
                                disabled: busy || !svc.available,
                                onClick: () => onAction(svc, svc.running ? 'stop' : 'start'),
                            }, svc.running ? '停止' : '启动'))),
                    svc.reason ? h('div', { className: 'zw-meta' }, svc.reason) : null,
                    svc.external ? h('div', { className: 'zw-meta' }, '不是这个控制台启动的，停不了') : null))),
                h('div', { className: 'zw-meta' }, `服务 ${running}/${list.length} 在跑，都是 detached 子进程，DSH 退出不会带走`));
        }

        /** 世界总览：只有世界内容（成员 / 设定 / 房间 / 相册 / 世界信息） */
        function WorldOverview({ worldData, onScreen, onNewWorld }) {
            const agents = worldData.agents || [];
            const room = worldData.roomDocs || [];
            const sections = [
                { key: 'settings', label: '世界设定', detail: `${(worldData.lore || []).length} 份设定 · 主文件${worldData.worldDoc && worldData.worldDoc.exists ? '已写' : '待补'}` },
                { key: 'room', label: '房间', detail: `${room.length} 份` },
                { key: 'album', label: '公共相册', detail: '点开看' },
                { key: 'chronicle', label: '编年史', detail: '按天记录大事' },
                { key: 'map', label: '地图', detail: `${(worldData.places || []).length || '—'} 个地点` },
            ];
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-row' },
                        h('div', { className: 'zw-label' }, '成员'),
                        h('button', { className: 'zw-btn', onClick: () => onScreen('roles') }, agents.length ? `全部 ${agents.length} 个 →` : '＋ 新建角色')),
                    h('div', { className: 'zw-meta' }, agents.length ? agents.map((a) => a.name).join('、') : '还没有角色。')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界内容'),
                    h('div', { className: 'zw-list' }, sections.map((section) => h('button', {
                        key: section.key, type: 'button', className: 'zw-item', onClick: () => onScreen(section.key),
                    }, h('div', { className: 'zw-row' },
                        h('span', null, section.label),
                        h('span', { className: 'zw-meta' }, `${section.detail} · 打开 →`)))))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界'),
                    h(Kv, { k: '名字', v: worldData.name }),
                    h(Kv, { k: 'id', v: worldData.id }),
                    h(Kv, { k: '创建于', v: fmt(worldData.createdAt) }),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: onNewWorld }, '＋ 新建世界'))));
        }

        /** 角色列表：状态 + 进入 + 唤醒全部 + 新建角色 */
        function RoleList({ world, worldData, models, busy, onAgent, onBack, onRefresh, onWakeAll }) {
            const agents = worldData.agents || [];
            const [statuses, setStatuses] = React.useState({});
            React.useEffect(() => {
                let alive = true;
                setStatuses({});
                (async () => {
                    const next = {};
                    await Promise.all(agents.map(async (item) => {
                        try {
                            const data = await api('/agent-status', { world, agent: item.id });
                            next[item.id] = data.session || {};
                        }
                        catch (e) {
                            next[item.id] = { valid: false, reason: String(e.message || e) };
                        }
                    }));
                    if (alive) setStatuses(next);
                })();
                return () => { alive = false; };
            }, [world, agents.length, agents.map((a) => a.id).join(',')]);
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('button', { className: 'zw-btn', onClick: onBack }, '← 总览'),
                    h('span', { className: 'zw-spacer' }),
                    h('button', { className: 'zw-btn', onClick: onWakeAll, disabled: busy, title: '会给每个角色发消息，花 token' }, busy ? '唤醒中…' : '唤醒全部')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '角色列表'),
                    agents.length
                        ? h('div', { className: 'zw-list' }, agents.map((item) => {
                            const session = statuses[item.id];
                            return h('button', { key: item.id, type: 'button', className: 'zw-item', onClick: () => onAgent(item.id) },
                                h('div', { className: 'zw-row' },
                                    h('span', null,
                                        h('span', { className: 'zw-dot' + (session && session.valid ? ' on' : ''), style: { background: item.color || undefined } }),
                                        ' ',
                                        h('strong', null, item.name),
                                        h('span', { className: 'zw-meta' }, ` ${item.id}`)),
                                    h('span', { className: 'zw-meta' }, `${sessionText(session)} →`)));
                        }))
                        : h('p', { className: 'zw-meta' }, '还没有角色，下面建一个。')),
                h(NewAgent, { world, models, onCreated: onRefresh }));
        }

        /** 世界设定：世界主文件（world.md）+ 设定文件（lore/*.md） */
        function WorldSettings({ world, worldData, onBack, onRefresh, onOpenFile, setError }) {
            const lore = worldData.lore || [];
            const doc = worldData.worldDoc || {};
            const [name, setName] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const create = async () => {
                const raw = name.trim();
                if (!raw || busy) return;
                const file = raw.endsWith('.md') ? raw : `${raw}.md`;
                if (/[\\/:*?"<>|]/.test(file) || file === '.md') {
                    setError('文件名不合法');
                    return;
                }
                setBusy(true);
                try {
                    await api('/file', { world, scope: 'world', path: `lore/${file}` }, {
                        method: 'PUT',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ text: `# ${file.replace(/\.md$/i, '')}\n\n` }),
                    });
                    setName('');
                    onRefresh();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界主文件'),
                    h('div', { className: 'zw-meta' }, doc.exists ? `shared/world.md · ${fmtBytes(doc.bytes)}` : '还没有 shared/world.md；写一份，它会作为「世界」注入她的提示词'),
                    h(Editor, { world, scope: 'world', agent: '', file: { path: 'world.md', name: 'world.md' }, onSaved: onRefresh })),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '设定文件'),
                    lore.length
                        ? h(FileList, { files: lore, empty: '', onOpen: (f) => onOpenFile({ scope: 'world', path: f.path }) })
                        : h('p', { className: 'zw-meta' }, '还没有设定文件。lore/ 下的每一份都会以索引形式注入她的提示词。'),
                    h('div', { className: 'zw-bar' },
                        h('input', {
                            className: 'zw-input', style: { flex: 1 }, placeholder: '新设定文件名，比如 地理.md',
                            'aria-label': '新设定文件名',
                            value: name,
                            onChange: (e) => setName(e.target.value),
                            onKeyDown: (e) => { if (e.key === 'Enter') create(); },
                        }),
                        h('button', { className: 'zw-btn', onClick: create, disabled: busy || !name.trim() }, busy ? '新建中…' : '新建'))));
        }

        /** 编年史：一天一个文件，只读。观察者接上后由它写。 */
        function WorldChronicle({ world, onBack, setError }) {
            const [state, setState] = React.useState({ loading: true, days: [], day: null, text: '' });

            const load = async (day) => {
                try {
                    const json = await api('/chronicle', { world, day });
                    setState({ loading: false, days: json.days || [], day: json.day || null, text: json.text || '' });
                }
                catch (e) {
                    setState({ loading: false, days: [], day: null, text: '' });
                    setError(String(e.message || e));
                }
            };
            React.useEffect(() => { load(); }, [world]);

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '编年史'),
                    h('div', { className: 'zw-meta' }, state.days.length
                        ? `已有 ${state.days.length} 天记录，点日期切换。`
                        : '还没有记录。等观察者会话接上后由它写入。'),
                    state.days.length
                        ? h('div', { className: 'zw-bar' }, state.days.map((d) => h('button', {
                            key: d, className: 'zw-btn',
                            style: d === state.day ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined,
                            onClick: () => load(d),
                        }, d)))
                        : null,
                    state.loading
                        ? h('p', { className: 'zw-meta' }, '读取中…')
                        : h('pre', {
                            className: 'zw-pre',
                            style: { border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', maxHeight: 420, overflow: 'auto' },
                        }, state.text || '（这一天还没有记录）')));
        }

        /** 地图：地点 + 道路（列表式，不做可视化）。 */
        function WorldMap({ world, onBack, setError }) {
            const [state, setState] = React.useState({ loading: true, places: [], roads: [], start: '' });
            const [newPlace, setNewPlace] = React.useState({ id: '', name: '', kind: 'scenery', room: '' });
            const [newRoad, setNewRoad] = React.useState({ from: '', to: '', ap: '2' });
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState('');

            const load = async () => {
                try {
                    const json = await api('/map');
                    const map = json.map || { places: [], roads: [] };
                    setState({ loading: false, places: map.places || [], roads: map.roads || [], start: map.start || '' });
                }
                catch (e) {
                    setState({ loading: false, places: [], roads: [], start: '' });
                    setError(String(e.message || e));
                }
            };
            React.useEffect(() => { load(); }, [world]);

            const save = async (places, roads) => {
                setBusy(true); setNote('');
                try {
                    const json = await post('/map', { places, roads, start: state.start || (places[0] && places[0].id) });
                    setState({ ...state, places, roads });
                    setNote(`已保存：${json.places} 个地点、${json.roads} 条路`);
                }
                catch (e) {
                    setNote(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            const addPlace = () => {
                const id = newPlace.id.trim();
                const name = newPlace.name.trim();
                if (!/^[a-z0-9_-]+$/.test(id)) {
                    setNote('地点 id 只能用小写字母、数字、-、_');
                    return;
                }
                if (!name) {
                    setNote('地点要有名字');
                    return;
                }
                save([...state.places, { id, name, kind: newPlace.kind, room: newPlace.room.trim() || undefined }], state.roads);
                setNewPlace({ id: '', name: '', kind: 'scenery', room: '' });
            };

            const addRoad = () => {
                const from = newRoad.from;
                const to = newRoad.to;
                const ap = Number(newRoad.ap);
                if (!from || !to || from === to) {
                    setNote('选两个不同的地点');
                    return;
                }
                if (!Number.isInteger(ap) || ap < 1 || ap > 9) {
                    setNote('距离是 1–9 的行动值');
                    return;
                }
                const exists = state.roads.some((r) => (r.from === from && r.to === to) || (r.from === to && r.to === from));
                if (exists) {
                    setNote('这两个地点之间已经有路了');
                    return;
                }
                save(state.places, [...state.roads, { from, to, ap }, { from: to, to: from, ap }]);
            };

            const removePlace = (id) => save(state.places.filter((p) => p.id !== id), state.roads.filter((r) => r.from !== id && r.to !== id));
            const removeRoad = (from, to) => save(state.places, state.roads.filter((r) => !((r.from === from && r.to === to) || (r.from === to && r.to === from))));

            // 道路是双向存的，列表里只显示一次
            const pairs = [];
            const seen = new Set();
            for (const road of state.roads) {
                const key = [road.from, road.to].sort().join('|');
                if (seen.has(key))
                    continue;
                seen.add(key);
                pairs.push(road);
            }
            const nameOf = (id) => (state.places.find((p) => p.id === id) || { name: id }).name;

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('button', { className: 'zw-btn', onClick: onBack }, '← 总览'),
                    h('span', { className: 'zw-spacer' }),
                    busy ? h('span', { className: 'zw-meta' }, '保存中…') : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '地点'),
                    state.places.length
                        ? h('div', { className: 'zw-list' }, state.places.map((place) => h('div', { key: place.id, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, `${place.name}（${place.id}）`, h('span', { className: 'zw-meta' }, ` · ${place.kind}${place.room ? ' · ' + place.room : ''}`)),
                                h('button', { className: 'zw-btn danger', onClick: () => removePlace(place.id), disabled: busy }, '删')))))
                        : h('p', { className: 'zw-meta' }, '还没有地点；第一次有人行动时会自动生成。'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: '0 0 120px' }, placeholder: 'id', 'aria-label': '新地点 id', value: newPlace.id, onChange: (e) => setNewPlace({ ...newPlace, id: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 120px' }, placeholder: '名字', 'aria-label': '新地点名字', value: newPlace.name, onChange: (e) => setNewPlace({ ...newPlace, name: e.target.value }) }),
                        h('select', { className: 'zw-input', style: { flex: '0 0 130px' }, 'aria-label': '地点类型', value: newPlace.kind, onChange: (e) => setNewPlace({ ...newPlace, kind: e.target.value }) },
                            h('option', { value: 'scenery' }, '景'),
                            h('option', { value: 'shop' }, '商店'),
                            h('option', { value: 'workplace' }, '工作'),
                            h('option', { value: 'home' }, '家')),
                        h('input', { className: 'zw-input', style: { flex: '1 1 120px' }, placeholder: '房间目录（可选）', 'aria-label': '房间目录', value: newPlace.room, onChange: (e) => setNewPlace({ ...newPlace, room: e.target.value }) }),
                        h('button', { className: 'zw-btn', onClick: addPlace, disabled: busy }, '＋ 地点')),
                    note ? h('p', { className: 'zw-meta', role: 'status' }, note) : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '道路'),
                    pairs.length
                        ? h('div', { className: 'zw-list' }, pairs.map((road) => h('div', { key: `${road.from}-${road.to}`, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, `${nameOf(road.from)} ↔ ${nameOf(road.to)}`),
                                h('span', { className: 'zw-actions' },
                                    h('span', { className: 'zw-meta' }, `${road.ap} 行动值`),
                                    h('button', { className: 'zw-btn danger', onClick: () => removeRoad(road.from, road.to), disabled: busy }, '删'))))))
                        : h('p', { className: 'zw-meta' }, '还没有路。'),
                    h('div', { className: 'zw-bar' },
                        h('select', { className: 'zw-input', style: { flex: '1 1 120px' }, 'aria-label': '从', value: newRoad.from, onChange: (e) => setNewRoad({ ...newRoad, from: e.target.value }) },
                            h('option', { value: '' }, '从…'),
                            state.places.map((p) => h('option', { key: p.id, value: p.id }, p.name))),
                        h('select', { className: 'zw-input', style: { flex: '1 1 120px' }, 'aria-label': '到', value: newRoad.to, onChange: (e) => setNewRoad({ ...newRoad, to: e.target.value }) },
                            h('option', { value: '' }, '到…'),
                            state.places.map((p) => h('option', { key: p.id, value: p.id }, p.name))),
                        h('input', { className: 'zw-input', style: { flex: '0 0 100px' }, placeholder: '1–9', 'aria-label': '距离', value: newRoad.ap, onChange: (e) => setNewRoad({ ...newRoad, ap: e.target.value }) }),
                        h('button', { className: 'zw-btn', onClick: addRoad, disabled: busy }, '＋ 路'))));
        }

        /** 角色当前的世界状态：位置、行动值、米钱邮票。 */
        function WorldStateLine({ world, agent }) {
            const [state, setState] = React.useState(null);
            React.useEffect(() => {
                let alive = true;
                api('/agent-world', { world, agent }).then(
                    (json) => { if (alive) setState(json); },
                    () => { if (alive) setState(null); },
                );
                return () => { alive = false; };
            }, [world, agent]);
            if (!state || !state.place)
                return null;
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '世界'),
                h(Kv, { k: '位置', v: state.place.name }),
                h(Kv, { k: '行动值', v: state.turnOpen ? state.ap : '—' }),
                h(Kv, { k: '米 / 钱 / 邮票', v: `${state.rice ?? '—'} 袋 · ¥${state.money ?? '—'} · ${state.stamps ?? '—'} 张` }));
        }

        function WorldSection({ title, onBack, children }) {
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, title),
                    children));
        }

        /** 运行：世界的进程（网关 / 窗户 / commands），不属于世界内容 */
        function WorldRuntime({ world, worldData, onBack, onChanged, setError }) {
            const [services, setServices] = React.useState([]);
            const [loading, setLoading] = React.useState(true);
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState('');

            const load = React.useCallback(async () => {
                try {
                    const json = await api('/services', { world });
                    setServices(json.services || []);
                    setError('');
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setLoading(false);
                }
            }, [world, setError]);

            React.useEffect(() => { load(); }, [load]);

            const runWorld = async (action) => {
                if (busy) return;
                if (action === 'stop') {
                    const ok = await askConfirm({
                        title: '停止世界',
                        message: '会先停掉所有服务，再取消每个角色正在跑的回合。继续？',
                        confirmLabel: '停止',
                        danger: true,
                    });
                    if (!ok) return;
                }
                setBusy(true); setNote('');
                try {
                    const json = await post(action === 'stop' ? '/world-stop' : '/world-start', { world });
                    const failed = (json.services || []).filter((svc) => !svc.ok);
                    if (failed.length)
                        setNote(`${failed.length} 个服务没${action === 'stop' ? '停下来' : '起来'}：${failed.map((svc) => `${svc.name}（${svc.error || svc.status}）`).join('；')}`);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    await load();
                    onChanged();
                    setBusy(false);
                }
            };

            const serviceAction = async (svc, action) => {
                if (busy) return;
                setBusy(true); setNote('');
                try {
                    const json = await post(action === 'stop' ? '/service-stop' : '/service-start', { world, id: svc.id });
                    if (!json || !json.ok)
                        setNote(`${svc.name}${action === 'stop' ? '停止' : '启动'}失败：${(json && json.error) || 'unknown'}`);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    await load();
                    setBusy(false);
                }
            };

            const live = worldData.state === 'running';
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-row' },
                        h('div', { className: 'zw-label' }, '世界进程'),
                        live
                            ? h('button', { className: 'zw-btn danger', onClick: () => runWorld('stop'), disabled: busy }, busy ? '停止中…' : '停止世界')
                            : h('button', { className: 'zw-btn primary', onClick: () => runWorld('start'), disabled: busy }, busy ? '启动中…' : '开始世界')),
                    h('div', { className: 'zw-meta' }, '开始只起服务，不唤醒角色；唤醒在角色页，会真的发消息、花 token。'),
                    note ? h('p', { className: 'zw-error', role: 'alert' }, note) : null,
                    loading ? h('p', { className: 'zw-meta' }, '读取中…') : h(ServiceList, { services, busy, onAction: serviceAction })));
        }

        /** 设置：不属于世界的全局项（根目录、默认模型） */
        function WorldConfig({ config, models, onBack, onSaved, setError }) {
            const [root, setRoot] = React.useState((config && config.root) || '');
            const [browsing, setBrowsing] = React.useState(false);
            const [modelChoice, setModelChoice] = React.useState(config && config.model ? config.model.provider + '::' + config.model.model : '');
            const [savingRoot, setSavingRoot] = React.useState(false);
            const [savingModel, setSavingModel] = React.useState(false);
            const [schedule, setSchedule] = React.useState(null);
            const [timesText, setTimesText] = React.useState('08:00, 12:30, 19:00');
            const [scheduleOn, setScheduleOn] = React.useState(true);
            const [budgetText, setBudgetText] = React.useState('');
            const [economy, setEconomy] = React.useState({ ricePrice: '', riceStock: '', stampPrice: '', allowance: '' });
            const [clock, setClock] = React.useState(null);
            const [clockOn, setClockOn] = React.useState(true);
            const [clockTime, setClockTime] = React.useState('23:59');
            const [clockPrompt, setClockPrompt] = React.useState('');
            const [clockBusy, setClockBusy] = React.useState(false);
            const [clockNote, setClockNote] = React.useState('');
            const [tickBusy, setTickBusy] = React.useState(false);
            const [tickNote, setTickNote] = React.useState('');

            const loadSchedule = React.useCallback(async () => {
                try {
                    const json = await api('/schedule');
                    setSchedule(json);
                    setTimesText((json.times || []).join(', '));
                    setScheduleOn(json.enabled !== false);
                    setBudgetText(json.dailyBudget === null || json.dailyBudget === undefined ? '' : String(json.dailyBudget));
                }
                catch (e) {
                    setTickNote(String(e.message || e));
                }
                try {
                    const json = await api('/economy');
                    setEconomy({
                        ricePrice: json.rice ? String(json.rice.price) : '',
                        riceStock: json.rice ? String(json.rice.stock) : '',
                        stampPrice: json.stamp ? String(json.stamp.price) : '',
                        allowance: json.allowance === null || json.allowance === undefined ? '' : String(json.allowance),
                    });
                }
                catch { /* 还没种下商店也正常 */ }
            }, []);
            React.useEffect(() => { loadSchedule(); }, [loadSchedule]);

            /** 钟：每天到点让每个角色写日记。和「节奏」是两件事，别混。 */
            const loadClock = React.useCallback(async () => {
                try {
                    const json = await api('/clock');
                    setClock(json);
                    setClockOn(json.enabled !== false);
                    setClockTime(json.time || '23:59');
                    setClockPrompt(json.prompt || '');
                }
                catch (e) {
                    setClockNote(String(e.message || e));
                }
            }, []);
            React.useEffect(() => { loadClock(); }, [loadClock]);

            const saveClock = async () => {
                if (clockBusy) return;
                setClockBusy(true); setClockNote('');
                try {
                    await post('/clock', { enabled: clockOn, time: clockTime.trim(), prompt: clockPrompt.trim() });
                    await loadClock();
                    setClockNote('已保存');
                }
                catch (e) {
                    setClockNote(String(e.message || e));
                }
                finally {
                    setClockBusy(false);
                }
            };

            const runClockNow = async () => {
                if (clockBusy) return;
                setClockBusy(true); setClockNote('');
                try {
                    const json = await post('/clock/run', {});
                    const list = json.results || [];
                    const ok = list.filter((item) => item.ok).length;
                    const failed = list.find((item) => !item.ok);
                    setClockNote(`${ok}/${list.length} 个角色记下了`
                        + (failed ? `（${failed.agent}: ${failed.error}）` : ''));
                    await loadClock();
                }
                catch (e) {
                    setClockNote(String(e.message || e));
                }
                finally {
                    setClockBusy(false);
                }
            };

            const saveSchedule = async () => {
                if (tickBusy) return;
                const times = timesText.split(/[,，\s]+/).filter(Boolean);
                if (!times.length) {
                    setTickNote('至少填一个时间');
                    return;
                }
                setTickBusy(true); setTickNote('');
                try {
                    await post('/schedule', { enabled: scheduleOn, times, dailyBudget: budgetText === '' ? null : Number(budgetText) });
                    const eco = {};
                    for (const [key, value] of Object.entries(economy)) {
                        if (String(value).trim() !== '')
                            eco[key] = Number(value);
                    }
                    await post('/economy', eco);
                    await loadSchedule();
                    setTickNote('已保存');
                }
                catch (e) {
                    setTickNote(String(e.message || e));
                }
                finally {
                    setTickBusy(false);
                }
            };

            const runRoundNow = async () => {
                if (tickBusy) return;
                setTickBusy(true); setTickNote('');
                try {
                    const json = await post('/schedule/run', {});
                    const list = json.results || [];
                    const acted = list.filter((item) => item.ok).length;
                    const failed = list.find((item) => !item.ok);
                    setTickNote(`跑了一轮：${acted}/${list.length} 个角色动了`
                        + (failed ? `（${failed.agent}: ${failed.error}）` : ''));
                    await loadSchedule();
                }
                catch (e) {
                    setTickNote(String(e.message || e));
                }
                finally {
                    setTickBusy(false);
                }
            };

            const saveRoot = async () => {
                if (!root.trim() || savingRoot) return;
                setSavingRoot(true);
                try {
                    await post('/config', { root: root.trim() });
                    await onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setSavingRoot(false);
                }
            };

            const saveModel = async () => {
                const [provider, model] = modelChoice.split('::');
                if (!provider || !model || savingModel) return;
                setSavingModel(true);
                try {
                    await post('/config/model', { provider, model });
                    await onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setSavingModel(false);
                }
            };

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界根目录'),
                    h('div', { className: 'zw-meta' }, '所有世界都放在这个目录下；换目录不会迁移旧数据。'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, value: root, 'aria-label': '世界根目录', onChange: (e) => setRoot(e.target.value) }),
                        h('button', { className: 'zw-btn', onClick: () => setBrowsing(true) }, '浏览…'),
                        h('button', { className: 'zw-btn', onClick: saveRoot, disabled: savingRoot || !root.trim() }, savingRoot ? '保存中…' : '保存'))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '默认模型'),
                    h('div', { className: 'zw-meta' }, '新建角色、没设模型时用它；角色自己的设置优先。'),
                    h('div', { className: 'zw-bar' },
                        h('select', { className: 'zw-input', style: { flex: '1 1 200px' }, 'aria-label': '默认模型', value: modelChoice, onChange: (e) => setModelChoice(e.target.value) },
                            h('option', { value: '' }, '跟随部署默认'),
                            models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                        h('button', { className: 'zw-btn', onClick: saveModel, disabled: savingModel || !modelChoice }, savingModel ? '保存中…' : '保存'))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '节奏'),
                    h('div', { className: 'zw-meta' }, '每天到点，按角色 id 顺序各跑一个回合（串行）。每个回合 10 行动值，用完就结束。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: scheduleOn, onChange: (e) => setScheduleOn(e.target.checked) }),
                            '开启'),
                        h('input', {
                            className: 'zw-input', style: { flex: 1 }, placeholder: '08:00, 12:30, 19:00',
                            'aria-label': '回合时间', value: timesText,
                            onChange: (e) => setTimesText(e.target.value),
                        }),
                        h('input', {
                            className: 'zw-input', style: { flex: '0 0 150px' }, placeholder: '每日额度（元）',
                            'aria-label': '每日额度', value: budgetText,
                            onChange: (e) => setBudgetText(e.target.value),
                        }),
                        h('button', { className: 'zw-btn', onClick: saveSchedule, disabled: tickBusy }, tickBusy ? '保存中…' : '保存'),
                        h('button', { className: 'zw-btn', onClick: runRoundNow, disabled: tickBusy }, '立刻跑一轮')),
                    h('div', { className: 'zw-label', style: { marginTop: 6 } }, '商店与零花'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '米价', 'aria-label': '米价', value: economy.ricePrice, onChange: (e) => setEconomy({ ...economy, ricePrice: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '米库存', 'aria-label': '米库存', value: economy.riceStock, onChange: (e) => setEconomy({ ...economy, riceStock: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '邮票价', 'aria-label': '邮票价', value: economy.stampPrice, onChange: (e) => setEconomy({ ...economy, stampPrice: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '每天零花', 'aria-label': '每天零花', value: economy.allowance, onChange: (e) => setEconomy({ ...economy, allowance: e.target.value }) })),
                    schedule
                        ? h('div', { className: 'zw-meta' },
                            schedule.times.map((time) => `${time} ${(schedule.runs && schedule.runs[time] ? schedule.runs[time].length : 0)} 人`).join(' · '),
                            ` · 今日约 ¥${Number(schedule.spend || 0).toFixed(2)}`,
                            schedule.dailyBudget ? ` / ¥${schedule.dailyBudget}` : ' · 不限额',
                            schedule.nextRunAt ? ` · 下次 ${fmt(schedule.nextRunAt)}` : '')
                        : null,
                    tickNote ? h('p', { className: 'zw-meta', role: 'status' }, tickNote) : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '钟'),
                    h('div', { className: 'zw-meta' }, '每天到点，让每个角色把当天记进日记（只记事实、写完就停）。和上面的「节奏」不是一回事：节奏跑回合，钟写日记。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: clockOn, onChange: (e) => setClockOn(e.target.checked) }),
                            '开启'),
                        h('input', {
                            className: 'zw-input', style: { flex: '0 0 110px' }, placeholder: '23:59',
                            'aria-label': '钟的时间', value: clockTime,
                            onChange: (e) => setClockTime(e.target.value),
                        }),
                        h('button', { className: 'zw-btn', onClick: saveClock, disabled: clockBusy }, clockBusy ? '保存中…' : '保存'),
                        h('button', { className: 'zw-btn', onClick: runClockNow, disabled: clockBusy }, '立刻跑一次')),
                    h('input', {
                        className: 'zw-input', style: { marginTop: 6 }, placeholder: '让她记什么（留空用默认）',
                        'aria-label': '钟的提示词', value: clockPrompt,
                        onChange: (e) => setClockPrompt(e.target.value),
                    }),
                    clock
                        ? h('div', { className: 'zw-meta' },
                            clock.enabled === false ? '已关闭' : `每天 ${clock.time}`,
                            clock.today ? ` · 今天 ${clock.today} 已花约 ¥${Number(clock.spend || 0).toFixed(2)}` : '',
                            clock.dailyBudget ? ` / ¥${clock.dailyBudget}` : ' · 不限额',
                            clock.lastClockDay ? ` · 上次记 ${clock.lastClockDay}` : '',
                            clock.nextRunAt ? ` · 下次 ${fmt(clock.nextRunAt)}` : '',
                            clock.unpricedModels && clock.unpricedModels.length
                                ? ` · 价目表里没有：${clock.unpricedModels.join('、')}（暂按 flash 记账）`
                                : '')
                        : null,
                    clockNote ? h('p', { className: 'zw-meta', role: 'status' }, clockNote) : null),
                browsing
                    ? h(DirBrowser, { onPick: (p) => { setRoot(p); setBrowsing(false); }, onClose: () => setBrowsing(false) })
                    : null);
        }

        /**
         * 角色工作室：全宽主列页面，只编辑角色内容（人设 / 提示词 / 日记 / 相册 / 说说 / 笔记）。
         *
         * 为什么单独一页而不是塞回设置：设置面板宽度是阅读宽度，长文编辑、大相册、
         * 多栏对比都嫌挤。这里走 `main` 插槽（官方 Plugins 页、任务页都是这么做的），
         * 仍然是 DSH 同源页面、同一套 cookie 鉴权、同一套主题 token，没有新增鉴权面。
         * 会话控制（唤醒 / 停止 / 模型 / 删除）不搬过来：那些要走 sessionController
         * 与 workspaceRegistry，留在一个 bundle 的 apply 闭包里最稳。
         */
        function Studio({ onLeave }) {
            const [config, setConfig] = React.useState(null);
            const [worlds, setWorlds] = React.useState([]);
            const [world, setWorld] = React.useState('');
            const [worldData, setWorldData] = React.useState(null);
            const [agent, setAgent] = React.useState('');
            const [agentData, setAgentData] = React.useState(null);
            const [tab, setTab] = React.useState('who');
            const [error, setError] = React.useState('');
            const [notice, setNotice] = React.useState('');
            const [loading, setLoading] = React.useState(true);
            const [openFile, setOpenFile] = React.useState(null);
            const [ask, setAsk] = React.useState(null);
            const worldRef = React.useRef('');
            const agentRef = React.useRef('');
            const targetRef = React.useRef(studioTarget.get());

            React.useEffect(() => { worldRef.current = world; }, [world]);
            React.useEffect(() => { agentRef.current = agent; }, [agent]);
            // 设置页和工作室可能同时挂着（主列切到工作室、设置面板还开着），
            // 谁后挂谁接管确认框；卸载时只还自己那一份，不能把对方的清掉。
            React.useEffect(() => {
                const mine = (options) => new Promise((resolve) => setAsk({ ...options, resolve }));
                confirmHost = mine;
                return () => { if (confirmHost === mine) confirmHost = null; };
            }, []);

            const loadAgent = React.useCallback(async (targetWorld, targetAgent) => {
                setError('');
                try {
                    setAgentData(await api('/agent', { world: targetWorld, agent: targetAgent }));
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            }, []);

            const loadAll = React.useCallback(async (prefer) => {
                setError('');
                try {
                    const cfg = await api('/config');
                    setConfig(cfg);
                    if (!cfg.configured) {
                        setLoading(false);
                        return;
                    }
                    const json = await api('/worlds');
                    const list = json.worlds || [];
                    setWorlds(list);
                    const wanted = prefer && prefer.world;
                    const target = list.find((w) => w.id === (wanted || worldRef.current)) || list[0];
                    if (!target) {
                        setWorld(''); setWorldData(null); setLoading(false);
                        return;
                    }
                    const data = await api('/world', { world: target.id });
                    setWorld(target.id);
                    setWorldData(data);
                    const agents = data.agents || [];
                    const wantedAgent = (prefer && prefer.agent) || agentRef.current;
                    const picked = agents.find((a) => a.id === wantedAgent) || agents[0];
                    if (picked) {
                        setAgent(picked.id);
                        if (prefer && prefer.tab) setTab(prefer.tab);
                        await loadAgent(target.id, picked.id);
                    }
                    else {
                        setAgent(''); setAgentData(null);
                    }
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setLoading(false);
                }
            }, [loadAgent]);

            React.useEffect(() => { loadAll(targetRef.current); }, [loadAll]);

            // 从设置页点进来时可能已经开着工作室：跟着模块级目标走，不重新挂载。
            React.useEffect(() => studioTarget.subscribe((next) => {
                const current = { world: worldRef.current, agent: agentRef.current };
                if (next.tab) setTab(next.tab);
                if ((next.world && next.world !== current.world) || (next.agent && next.agent !== current.agent)) {
                    setOpenFile(null);
                    loadAll({ world: next.world || current.world, agent: next.agent || current.agent, tab: next.tab });
                }
            }), [loadAll]);

            const pickAgent = async (id) => {
                setAgent(id); setAgentData(null); setError(''); setNotice(''); setOpenFile(null);
                await loadAgent(worldRef.current, id);
            };

            const refreshAgent = async (patch) => {
                if (!agentRef.current) return;
                try {
                    const data = await api('/agent', { world: worldRef.current, agent: agentRef.current });
                    setAgentData(patch ? { ...data, ...patch } : data);
                }
                catch (e) {
                    setNotice(String(e.message || e));
                }
            };

            const confirmEl = ask
                ? h(Modal, { title: ask.title || '确认', onClose: () => { ask.resolve(false); setAsk(null); } },
                    h('div', { className: 'zw-modal-body', style: { padding: 16 } },
                        h('p', { style: { margin: 0 } }, ask.message)),
                    h('div', { className: 'zw-bar', style: { padding: '12px 16px', borderTop: '1px solid var(--line)' } },
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: () => { ask.resolve(false); setAsk(null); } }, '取消'),
                        h('button', {
                            className: ask.danger ? 'zw-btn danger' : 'zw-btn primary',
                            onClick: () => { ask.resolve(true); setAsk(null); },
                        }, ask.confirmLabel || '确定')))
                : null;

            // 主列页不归任何滚动容器管，自己滚；窗口 chrome 的净空也自己留。
            // children 要展开：当成一个数组塞进 h() 会触发 React 的 key 警告。
            const page = (...children) => h('div', { className: 'zw-studio-scroll' }, h('div', { className: 'zw zw-wide' }, h('style', null, CSS), ...children));

            if (loading) return page(h('p', { className: 'zw-meta' }, '读取中…'));

            if (!config || !config.configured) {
                return page(h('div', { className: 'zw-empty' },
                    h('h3', null, '还没有世界根目录'),
                    h('div', null, '先去设置里的「THE WORLD」指定根目录。')));
            }

            if (error && !worldData) {
                return page(h('p', { className: 'zw-error', role: 'alert' }, '出错了：' + error),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: () => { setError(''); setLoading(true); loadAll(targetRef.current); } }, '重试')));
            }

            if (!worldData || !(worldData.agents || []).length) {
                return page(h('div', { className: 'zw-empty' },
                    h('h3', null, '这个世界还没有角色'),
                    h('div', null, '去设置里的「THE WORLD」新建一个角色，再回来编辑她的内容。'),
                    h('div', { className: 'zw-bar', style: { justifyContent: 'center', marginTop: 12 } },
                        h('button', { className: 'zw-btn', onClick: () => { setLoading(true); loadAll(targetRef.current); } }, '刷新'))));
            }

            const agentMeta = (worldData.agents || []).find((a) => a.id === agent);
            const accent = (agentMeta && agentMeta.color) || '#c49a52';
            const studioTabs = [['who', '她是谁'], ['prompt', '提示词'], ['diary', '记录'], ['album', '相册'], ['posts', '说说'], ['files', '笔记']];

            return h('div', { className: 'zw-studio-scroll', style: { '--accent': accent, '--on-accent': inkOn(accent) } },
                h('div', { className: 'zw zw-wide' },
                h('style', null, CSS),
                h('div', { className: 'zw-studio-head' },
                    h('div', { className: 'zw-hero-main' },
                        h('div', { className: 'zw-eyebrow' }, 'STUDIO'),
                        h('h2', { className: 'zw-title' }, agentMeta ? agentMeta.name : agent),
                        h('div', { className: 'zw-state' },
                            h('span', { className: 'zw-dot on' }),
                            `${worldData.name} · ${(worldData.agents || []).length} 个成员`)),
                    h('span', { className: 'zw-spacer' }),
                    worlds.length > 1
                        ? h('select', {
                            className: 'zw-input', style: { width: 'auto', flex: '0 0 auto' },
                            value: world, title: '切换世界', 'aria-label': '切换世界',
                            // 切世界要连角色一起重选：只换 worldData 会留下上一个世界的
                            // agent，agentData 被清空后整页空着。
                            onChange: (e) => { setOpenFile(null); setLoading(true); loadAll({ world: e.target.value, tab }); },
                        }, worlds.map((w) => h('option', { key: w.id, value: w.id }, w.name || w.id)))
                        : null,
                    h('button', { className: 'zw-btn', onClick: () => { setLoading(true); loadAll({ world, agent, tab }); } }, '刷新'),
                    onLeave ? h('button', { className: 'zw-btn', onClick: onLeave }, '回到对话') : null),
                (worldData.agents || []).length > 1
                    ? h('div', { className: 'zw-bar' }, (worldData.agents || []).map((a) => h('button', {
                        key: a.id,
                        className: 'zw-chip',
                        'aria-pressed': a.id === agent ? 'true' : 'false',
                        style: { borderColor: a.id === agent ? a.color : undefined },
                        onClick: () => pickAgent(a.id),
                    }, a.name)))
                    : null,
                (error || notice)
                    ? h(Banner, {
                        tone: error ? 'error' : 'info',
                        text: error || notice,
                        onDismiss: () => { setError(''); setNotice(''); },
                    })
                    : null,
                h('div', { className: 'zw-tabs', role: 'tablist', 'aria-label': '角色内容标签' },
                    studioTabs.map(([id, label]) => h('button', {
                        key: id,
                        role: 'tab',
                        'aria-selected': tab === id ? 'true' : 'false',
                        className: 'zw-tab',
                        onClick: () => setTab(id),
                    }, label))),
                agentData
                    ? h(AgentView, {
                        world, agent, agentData, models: [], tab, setNotice,
                        onRefresh: refreshAgent,
                        onOpenFile: setOpenFile,
                        onDelete: null,
                    })
                    : h('p', { className: 'zw-meta' }, error ? '' : '读取中…'),
                openFile
                    ? h(ModalFile, {
                        world, scope: openFile.scope, agent: openFile.agent || agent,
                        path: openFile.path, readOnly: openFile.readOnly,
                        onClose: () => setOpenFile(null),
                    })
                    : null,
                confirmEl));
        }

        function Page() {
            const [config, setConfig] = React.useState(null);
            const [worlds, setWorlds] = React.useState([]);
            const [world, setWorld] = React.useState('');
            const [worldData, setWorldData] = React.useState(null);
            const [agent, setAgent] = React.useState('');
            const [agentData, setAgentData] = React.useState(null);
            const [models, setModels] = React.useState([]);
            const [tab, setTab] = React.useState('overview');
            const [worldScreen, setWorldScreen] = React.useState('overview');
            const [error, setError] = React.useState('');
            const [notice, setNotice] = React.useState('');
            const [loading, setLoading] = React.useState(true);
            const [screen, setScreen] = React.useState('');
            const [waking, setWaking] = React.useState(false);
            const [wakeBusy, setWakeBusy] = React.useState(false);
            const [openFile, setOpenFile] = React.useState(null);
            const [ask, setAsk] = React.useState(null);
            const worldRef = React.useRef('');
            const agentRef = React.useRef('');

            React.useEffect(() => { worldRef.current = world; }, [world]);
            React.useEffect(() => { agentRef.current = agent; }, [agent]);
            React.useEffect(() => {
                const mine = (options) => new Promise((resolve) => setAsk({ ...options, resolve }));
                confirmHost = mine;
                return () => { if (confirmHost === mine) confirmHost = null; };
            }, []);

            const loadAll = React.useCallback(async (preferId) => {
                setError('');
                try {
                    const cfg = await api('/config');
                    setConfig(cfg);
                    api('/models').then((m) => setModels(m.models || []), () => {});
                    if (!cfg.configured) {
                        setLoading(false);
                        return;
                    }
                    const json = await api('/worlds');
                    const list = json.worlds || [];
                    setWorlds(list);
                    const keep = preferId || worldRef.current;
                    const target = list.find((w) => w.id === keep) || list[0];
                    if (!target) {
                        setWorld('');
                        setWorldData(null);
                        setLoading(false);
                        return;
                    }
                    setWorld(target.id);
                    setWorldData(await api('/world', { world: target.id }));
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setLoading(false);
                }
            }, []);

            React.useEffect(() => { loadAll(); }, [loadAll]);

            const openWorld = async (id) => {
                const prevWorld = worldRef.current;
                const prevData = worldData;
                setAgent(''); setAgentData(null); setTab('overview'); setWorldScreen('overview'); setNotice(''); setError('');
                try {
                    const data = await api('/world', { world: id });
                    setWorld(id);
                    setWorldData(data);
                }
                catch (e) {
                    setWorld(prevWorld);
                    setWorldData(prevData);
                    setError(String(e.message || e));
                }
            };

            const openAgent = async (id) => {
                setAgent(id); setAgentData(null); setTab('overview'); setNotice(''); setError('');
                try {
                    setAgentData(await api('/agent', { world: worldRef.current, agent: id }));
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            const refreshAgent = async (patch) => {
                if (!agentRef.current) return;
                try {
                    const data = await api('/agent', { world: worldRef.current, agent: agentRef.current });
                    setAgentData(patch ? { ...data, ...patch } : data);
                }
                catch (e) {
                    setNotice(String(e.message || e));
                }
            };

            const refreshStatus = async () => {
                if (!agentRef.current) return;
                try {
                    const status = await api('/agent-status', { world: worldRef.current, agent: agentRef.current });
                    setAgentData((prev) => (prev ? { ...prev, session: status.session, meta: { ...prev.meta, ...(status.meta || {}) } } : prev));
                }
                catch { /* 轮询失败不打扰用户 */ }
            };

            React.useEffect(() => {
                if (!agent) return undefined;
                const timer = setInterval(() => { refreshStatus(); }, 4000);
                return () => clearInterval(timer);
            }, [agent, world]);

            const reloadWorld = async () => {
                try { setWorldData(await api('/world', { world: worldRef.current })); }
                catch (e) { setError(String(e.message || e)); }
            };

            const wake = async () => {
                if (!agent || waking) return;
                setWaking(true); setNotice('');
                try {
                    const valid = Boolean(agentData && agentData.session && agentData.session.valid);
                    const json = valid
                        ? await post('/agent-wake', { world, agent })
                        : await post('/agent-session', { world, agent });
                    await refreshAgent();
                    if (!json.woke)
                        setNotice('唤醒没有产生事件：' + (json.error || 'unknown'));
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setWaking(false);
                }
            };

            const stop = async () => {
                const ok = await askConfirm({
                    title: '停止角色',
                    message: `取消 ${agent} 当前正在跑的回合？`,
                    confirmLabel: '停止',
                    danger: true,
                });
                if (!ok) return;
                try {
                    await post('/agent-stop', { world, agent });
                    await refreshAgent();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            const wakeAll = async () => {
                if (wakeBusy) return;
                const ok = await askConfirm({
                    title: '唤醒全部',
                    message: '会给每个角色发一条消息，产生模型请求（花 token）。继续？',
                    confirmLabel: '唤醒',
                });
                if (!ok) return;
                setWakeBusy(true); setNotice('');
                try {
                    const json = await post('/world-start', { world, wake: true });
                    const failed = (json.services || []).filter((svc) => !svc.ok);
                    const woken = (json.results || []).reduce((sum, item) => sum + (item.woke || 0), 0);
                    if (failed.length)
                        setNotice(`${failed.length} 个服务没起来：${failed.map((svc) => `${svc.name}（${svc.error || svc.status}）`).join('；')}`);
                    else if (woken === 0)
                        setNotice('这次没有唤醒任何会话（看服务端日志）');
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    await reloadWorld();
                    setWakeBusy(false);
                }
            };

            const deleteAgent = async (id) => {                const ok = await askConfirm({
                    title: '删除角色',
                    message: `删除「${id}」？家目录会移到 trash（可恢复），token 会删掉，DSH 会话不动。`,
                    confirmLabel: '删除',
                    danger: true,
                });
                if (!ok) return;
                try {
                    await api('/agent', { world, agent: id, confirm: id }, { method: 'DELETE' });
                    setAgent(''); setAgentData(null); setTab('overview');
                    await reloadWorld();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            /**
             * 跳到角色工作室（另一个插槽里的页面）。
             * 先把目标写进模块级状态，再切主列；主列页没挂载时由它挂载后读取。
             * 没有 layout 服务（自定义客户端组合）就退化成提示，不抛错。
             */
            const openStudio = (nextTab) => {
                studioTarget.open({ world: worldRef.current, agent: agentRef.current, tab: nextTab || 'who' });
                const layout = ctxRef && ctxRef.get && ctxRef.get('layout');
                if (layout && typeof layout.selectPanel === 'function') {
                    try {
                        layout.selectPanel(STUDIO_PANEL_ID);
                        return;
                    }
                    catch (e) {
                        setNotice('打不开工作室：' + String(e.message || e));
                        return;
                    }
                }
                setNotice('这个客户端没有主列导航服务，工作室打不开；用侧栏入口试试。');
            };

            const confirmEl = ask
                ? h(Modal, { title: ask.title || '确认', onClose: () => { ask.resolve(false); setAsk(null); } },
                    h('div', { className: 'zw-modal-body', style: { padding: 16 } },
                        h('p', { style: { margin: 0 } }, ask.message)),
                    h('div', { className: 'zw-bar', style: { padding: '12px 16px', borderTop: '1px solid var(--line)' } },
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: () => { ask.resolve(false); setAsk(null); } }, '取消'),
                        h('button', {
                            className: ask.danger ? 'zw-btn danger' : 'zw-btn primary',
                            onClick: () => { ask.resolve(true); setAsk(null); },
                        }, ask.confirmLabel || '确定')))
                : null;

            if (loading) return h('div', { className: 'zw' }, h('style', null, CSS), h('p', { className: 'zw-meta' }, '读取中…'));

            if (!config || !config.configured) {
                return h(Setup, { onDone: () => { setLoading(true); loadAll(); } });
            }

            if (screen === 'root') {
                return h(Setup, {
                    onCancel: () => setScreen(''),
                    onDone: async () => {
                        setScreen('');
                        setAgent('');
                        setAgentData(null);
                        setLoading(true);
                        await loadAll();
                    },
                });
            }

            if (screen === 'new-world') {
                return h(CreateWorld, { onCancel: () => setScreen(''), onDone: async (createdId) => { setScreen(''); setLoading(true); await loadAll(createdId); } });
            }

            if (error && !worldData) {
                return h('div', { className: 'zw' },
                    h('style', null, CSS),
                    h('p', { className: 'zw-error', role: 'alert' }, '出错了：' + error),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: () => { setError(''); setLoading(true); loadAll(); } }, '重试'),
                        h('button', { className: 'zw-btn', onClick: () => { setError(''); setScreen('root'); } }, '改根目录')));
            }

            if (!worldData) {
                return h('div', { className: 'zw' },
                    h('style', null, CSS),
                    h(CreateWorld, { onDone: async (createdId) => { setLoading(true); await loadAll(createdId); } }));
            }

            const agentMeta = (worldData.agents || []).find((a) => a.id === agent);
            const accent = (agentMeta && agentMeta.color) || '#c49a52';
            const session = agentData && agentData.session;
            // 设置里只留会话相关的「概览」；内容编辑搬到侧栏的「角色工作室」。
            const agentTabs = [['overview', '概览']];

            const eyebrow = agent ? `AGENT · ${String(agent).toUpperCase()}` : `WORLD · ${String(worldData.id).toUpperCase()}`;
            const title = agent ? (agentMeta ? agentMeta.name : agent) : worldData.name;
            const heroState = agent
                ? `${sessionText(session)}${agentData && agentData.meta && agentData.meta.woke ? ' · 已唤醒过' : ''}`
                : `${worldData.state === 'running' ? '运行中' : '已停止'} · ${(worldData.agents || []).length} 个成员 · ${(worldData.roomDocs || []).length} 份房间文档`;

            const worldContent = () => {
                if (worldScreen === 'roles') {
                    return h(RoleList, {
                        world, worldData, models,
                        busy: wakeBusy,
                        onAgent: openAgent,
                        onBack: () => setWorldScreen('overview'),
                        onRefresh: reloadWorld,
                        onWakeAll: wakeAll,
                    });
                }
                if (worldScreen === 'settings') {
                    return h(WorldSettings, {
                        world, worldData,
                        onBack: () => setWorldScreen('overview'),
                        onRefresh: reloadWorld,
                        onOpenFile: setOpenFile,
                        setError,
                    });
                }
                if (worldScreen === 'room') {
                    return h(WorldSection, {
                        title: '房间',
                        onBack: () => setWorldScreen('overview'),
                        children: h(FileList, {
                            files: (worldData.roomDocs || []).map((f) => ({ ...f, label: f.name })),
                            empty: '房间里还没有 md。',
                            onOpen: (f) => setOpenFile({ scope: 'world', path: f.path, readOnly: true }),
                        }),
                    });
                }
                if (worldScreen === 'album') {
                    return h(WorldSection, {
                        title: '公共相册',
                        onBack: () => setWorldScreen('overview'),
                        children: h(AlbumPane, { world, scope: 'world' }),
                    });
                }
                if (worldScreen === 'chronicle') {
                    return h(WorldChronicle, {
                        world,
                        onBack: () => setWorldScreen('overview'),
                        setError,
                    });
                }
                if (worldScreen === 'map') {
                    return h(WorldMap, {
                        world,
                        onBack: () => setWorldScreen('overview'),
                        setError,
                    });
                }
                if (worldScreen === 'runtime') {
                    return h(WorldRuntime, {
                        world, worldData,
                        onBack: () => setWorldScreen('overview'),
                        onChanged: reloadWorld,
                        setError,
                    });
                }
                if (worldScreen === 'config') {
                    return h(WorldConfig, {
                        config, models,
                        onBack: () => setWorldScreen('overview'),
                        onSaved: async () => { await loadAll(); },
                        setError,
                    });
                }
                return h(WorldOverview, {
                    worldData,
                    onScreen: setWorldScreen,
                    onNewWorld: () => setScreen('new-world'),
                });
            };

            return h('div', { className: 'zw', style: { '--accent': accent, '--on-accent': inkOn(accent) } },
                h('style', null, CSS),
                h('div', { className: 'zw-hero' },
                    h('div', { className: 'zw-hero-main' },
                        h('div', { className: 'zw-eyebrow' }, eyebrow),
                        h('h2', { className: 'zw-title' }, title),
                        h('div', { className: 'zw-state' },
                            h('span', { className: 'zw-dot' + (agent ? (session && session.valid ? ' on' : '') : (worldData.state === 'running' ? ' on' : '')) }),
                            heroState)),
                    agent
                        ? ((session && session.running)
                            ? h('button', { className: 'zw-power ghost', onClick: stop }, '停止')
                            : h('button', { className: 'zw-power', onClick: wake, disabled: waking || !agentData },
                                waking ? '唤醒中…' : ((session && session.valid) ? '再唤醒' : '唤醒')))
                        : null),
                (error || notice)
                    ? h(Banner, {
                        tone: error ? 'error' : 'info',
                        text: error || notice,
                        onDismiss: () => { setError(''); setNotice(''); },
                    })
                    : null,
                h('div', { className: 'zw-bar' },
                    agent
                        ? (worldData.agents || []).map((a) => h('button', {
                            key: a.id,
                            className: 'zw-btn',
                            style: a.id === agent ? { borderColor: a.color, background: 'var(--accent-soft)' } : { borderColor: a.color },
                            onClick: () => openAgent(a.id),
                        }, a.name))
                        : null,
                    h('span', { className: 'zw-spacer' }),
                    !agent && worlds.length > 1
                        ? h('select', {
                            className: 'zw-input',
                            style: { width: 'auto', flex: '0 0 auto' },
                            value: world,
                            title: '切换世界',
                            'aria-label': '切换世界',
                            onChange: (e) => { openWorld(e.target.value); },
                        }, worlds.map((w) => h('option', { key: w.id, value: w.id }, w.name || w.id)))
                        : null,
                    agent
                        ? h('button', { className: 'zw-btn', onClick: () => { setAgent(''); setAgentData(null); setTab('overview'); setWorldScreen('overview'); setError(''); setNotice(''); } }, '← 世界')
                        : h('button', { className: 'zw-btn', onClick: () => setWorldScreen('runtime') }, '运行'),
                    !agent ? h('button', { className: 'zw-btn', onClick: () => setWorldScreen('config') }, '设置') : null,
                    h('button', { className: 'zw-btn', onClick: () => { setLoading(true); loadAll(); } }, '刷新')),
                agent && agentTabs.length > 1
                    ? h('div', { className: 'zw-tabs', role: 'tablist', 'aria-label': '角色标签' },
                        agentTabs.map(([id, label]) => h('button', {
                            key: id,
                            role: 'tab',
                            'aria-selected': tab === id ? 'true' : 'false',
                            className: 'zw-tab',
                            onClick: () => setTab(id),
                        }, label)))
                    : null,
                agent
                    ? h(AgentView, {
                        world, agent, agentData, models, tab, setNotice,
                        onRefresh: refreshAgent,
                        onOpenFile: setOpenFile,
                        onDelete: deleteAgent,
                        onOpenStudio: openStudio,
                    })
                    : worldContent(),
                openFile
                    ? h(ModalFile, {
                        world, scope: openFile.scope, agent: openFile.agent || agent,
                        path: openFile.path, readOnly: openFile.readOnly,
                        onClose: () => setOpenFile(null),
                    })
                    : null,
                confirmEl);
        }

        /**
         * 侧栏入口的图标。侧栏只给尺寸和选中态，标签由它自己从注册项里取，
         * 所以这里只画一个 glyph——不能包一层 span，否则会变成行内基线、图标被顶高。
         */
        function StudioIcon({ size }) {
            const edge = Number(size) || 16;
            return h('svg', {
                width: edge, height: edge, viewBox: '0 0 16 16',
                fill: 'none', stroke: 'currentColor', strokeWidth: 1.4,
                strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
            },
                h('path', { d: 'M2.2 12.6V4.2a1 1 0 0 1 1-1h9.6a1 1 0 0 1 1 1v8.4' }),
                h('path', { d: 'M2.2 12.6h11.6' }),
                h('path', { d: 'M5 6.4h6M5 8.8h4' }));
        }

        const exports = { inject: ['slots'] };
        Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
        exports.apply = function (ctx) {
            ctxRef = ctx;
            ctx.effect(() => () => { if (ctxRef === ctx) ctxRef = null; });
            ctx.slots.inject('settings.section', function () {
                return ctx.slots.register({ name: 'settings.section', id: 'zawaluduo', order: 29, label: 'THE WORLD' }, function () { return h(Page); });
            });
            // 角色工作室：主列整页 + 侧栏一行入口。
            // 和官方 Plugins / 任务页同一套做法：同一个 key 同时进 `main` 与
            // `sidebar.panellist`，点侧栏那行由 layout 服务选主列。
            // 两个 inject 都是可选的（`ctx.slots.inject` 只在插槽存在时回调），
            // 自定义客户端组合里没有 layout 时设置页照常工作，只是跳不过去。
            ctx.slots.inject('main', function () {
                return ctx.slots.register({ name: 'main', key: STUDIO_PANEL_ID }, function () {
                    return h(Studio, {
                        onLeave: () => {
                            const layout = ctx.get && ctx.get('layout');
                            if (layout && typeof layout.selectPanel === 'function')
                                layout.selectPanel(null);
                        },
                    });
                });
            });
            ctx.slots.inject('sidebar.panellist', function () {
                return ctx.slots.register({
                    name: 'sidebar.panellist',
                    id: STUDIO_PANEL_ID,
                    order: 29,
                    label: 'THE WORLD · 角色',
                }, function () { return h(StudioIcon); });
            });
        };
        return exports;
    },
});
