/**
 * THE WORLD · Client 半边（控制台）
 *
 * 设计语言参考 dsh-world：暖色、衬线标题、顶部光晕英雄卡、下划线标签、纸感卡片。
 * 强调色取当前角色自己的颜色。
 */
window.__ModuleLoader__.load({
    id: 'dsh-zawaluduo',
    factory(require) {
        const React = require('react');
        const h = React.createElement;

        const CSS = `
.zw{--ink:var(--dsw-alias-label-primary,#2a2620);--soft:var(--dsw-alias-label-tertiary,#8b8475);
--accent:#c49a52;--line:color-mix(in srgb,currentColor 13%,transparent);
--paper:color-mix(in srgb,currentColor 3.5%,transparent);
--glow:color-mix(in srgb,var(--accent) 22%,transparent);--warn:#c4553a;
--serif:"Noto Serif SC","Source Han Serif SC","Songti SC",STSong,SimSun,serif;
max-width:820px;display:flex;flex-direction:column;gap:18px;font-size:13px;line-height:1.65;color:var(--ink)}
.zw *{box-sizing:border-box}
.zw-hero{position:relative;display:flex;align-items:flex-end;gap:16px;padding:18px 20px 16px;border:1px solid var(--line);border-radius:14px;
background:radial-gradient(120% 140% at 100% 0%,var(--glow),transparent 55%),var(--paper);overflow:hidden}
.zw-eyebrow{font:500 11px/1 var(--serif);letter-spacing:.22em;color:var(--soft);text-transform:uppercase}
.zw-title{font:600 24px/1.25 var(--serif);letter-spacing:.04em;margin:2px 0 0}
.zw-state{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--soft);margin-top:6px}
.zw-dot{width:8px;height:8px;border-radius:50%;background:var(--soft);opacity:.55;display:inline-block}
.zw-dot.on{background:var(--accent);opacity:1;box-shadow:0 0 0 0 var(--glow);animation:zw-breathe 2.6s ease-in-out infinite}
@keyframes zw-breathe{0%,100%{box-shadow:0 0 0 0 var(--glow)}50%{box-shadow:0 0 0 7px transparent}}
.zw-power{margin-left:auto;font:600 13px var(--serif);letter-spacing:.2em;padding:9px 20px;border-radius:999px;border:1px solid var(--accent);
background:var(--accent);color:#fffaf0;cursor:pointer;box-shadow:0 6px 18px -8px var(--accent);transition:transform .15s,box-shadow .2s}
.zw-power:hover{transform:translateY(-1px);box-shadow:0 10px 22px -8px var(--accent)}
.zw-power.ghost{background:transparent;color:var(--ink);border-color:var(--line);box-shadow:none}
.zw-power:disabled{opacity:.5;cursor:default;transform:none}
.zw-tabs{display:flex;flex-wrap:wrap;gap:2px;border-bottom:1px solid var(--line);padding:0 4px}
.zw-tab{position:relative;font:500 13px var(--serif);letter-spacing:.12em;padding:8px 14px 10px;background:none;border:0;color:var(--soft);cursor:pointer}
.zw-tab:after{content:"";position:absolute;left:50%;right:50%;bottom:-1px;height:2px;background:var(--accent);transition:left .25s,right .25s}
.zw-tab.on{color:var(--ink)}.zw-tab.on:after{left:12px;right:12px}
.zw-pane{display:flex;flex-direction:column;gap:14px}
.zw-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.zw-card{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:var(--paper);display:flex;flex-direction:column;gap:8px;min-width:0}
.zw-label{font:500 12px var(--serif);letter-spacing:.16em;color:var(--soft);display:flex;align-items:center;gap:8px}
.zw-label:before{content:"";width:14px;height:1px;background:var(--accent)}
.zw-kv{display:flex;justify-content:space-between;gap:10px;font-size:12.5px}
.zw-kv span:first-child{color:var(--soft)}
.zw-empty{border:1px dashed var(--line);border-radius:12px;padding:26px 20px;text-align:center;color:var(--soft)}
.zw-empty h3{font:600 18px var(--serif);color:var(--ink);margin:0 0 6px;letter-spacing:.03em}
.zw-steps{list-style:none;padding:0;margin:16px auto 0;display:flex;flex-direction:column;gap:9px;text-align:left;max-width:430px}
.zw-steps li{display:flex;gap:10px;align-items:flex-start;font-size:12.5px}
.zw-step-no{flex:none;width:20px;height:20px;border-radius:50%;border:1px solid var(--accent);color:var(--accent);font:600 11px/18px var(--serif);text-align:center}
.zw-btn{font:500 12.5px var(--serif);padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer}
.zw-btn:hover{border-color:var(--accent);color:var(--accent)}
.zw-btn.primary{background:var(--accent);border-color:var(--accent);color:#fffaf0}
.zw-btn:disabled{opacity:.45;cursor:default}
.zw-input{width:100%;font:inherit;font-size:13px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit}
.zw-text{width:100%;min-height:240px;resize:vertical;font:inherit;font-size:13px;line-height:1.75;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit}
.zw-meta{color:var(--soft);font-size:12px}
.zw-error{color:var(--warn);font-size:12.5px}
.zw-pre{white-space:pre-wrap;word-break:break-word;font:inherit;margin:0}
.zw-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}
.zw-photos img{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:10px;border:1px solid var(--line);display:block}
.zw-post{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:6px}
.zw-row{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.zw-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.zw-list{display:flex;flex-direction:column;gap:8px}
.zw-item{border:1px solid var(--line);border-radius:10px;padding:10px 12px;cursor:pointer}
.zw-item:hover{border-color:var(--accent)}
.zw-overlay{position:fixed;inset:0;z-index:1000;background:rgba(15,18,24,.42);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:24px}
.zw-modal{background:var(--dsw-alias-bg,#fff);color:inherit;border:1px solid var(--line);border-radius:14px;width:640px;max-width:100%;max-height:78vh;
display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.28)}
.zw-modal-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line);font:600 14px var(--serif);letter-spacing:.08em}
.zw-modal-body{flex:1;overflow:auto;padding:8px 10px}
.zw-folder{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;cursor:pointer;font-size:13px}
.zw-folder:hover{background:var(--paper)}
.zw-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.zw-spacer{margin-left:auto}
`;

        function api(path, params, options) {
            const query = Object.entries(params || {})
                .filter(([, v]) => v !== undefined && v !== null && v !== '')
                .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
                .join('&');
            const url = `/dsh-zawaluduo${path}${query ? '?' + query : ''}`;
            return fetch(url, { headers: { accept: 'application/json' }, ...(options || {}) }).then((res) => {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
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

        function Kv({ k, v }) {
            return h('div', { className: 'zw-kv' }, h('span', null, k), h('span', null, String(v ?? '—')));
        }

        function Editor({ world, scope, agent, file }) {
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
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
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
                    onChange: (e) => { setState({ loading: false, text: e.target.value }); setDirty(true); },
                }),
                error ? h('p', { className: 'zw-error' }, error) : null);
        }

        function FileList({ files, onOpen, empty }) {
            if (!files.length) return h('p', { className: 'zw-meta' }, empty);
            return h('div', { className: 'zw-list' }, files.map((f) => h('div', { key: f.path, className: 'zw-item', onClick: () => onOpen(f) },
                h('div', { className: 'zw-row' },
                    h('span', null, f.path),
                    h('span', { className: 'zw-meta' }, f.bytes === '' ? '' : `${f.bytes} 字节`)))));
        }

        function Album({ photos, world, scope, agent }) {
            if (!photos.length) return h('p', { className: 'zw-meta' }, '还没有图片。');
            const href = (p) => `/dsh-zawaluduo/photo?world=${encodeURIComponent(world)}&scope=${scope}${agent ? '&agent=' + encodeURIComponent(agent) : ''}&path=${encodeURIComponent(p.rel)}`;
            return h('div', { className: 'zw-photos' }, photos.map((p) => h('a', { key: p.rel, href: href(p), target: '_blank', rel: 'noreferrer', title: p.name },
                h('img', { src: href(p), alt: p.name, loading: 'lazy' }))));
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
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            const remove = async (index) => {
                if (!window.confirm('删掉这条说说？')) return;
                try {
                    const json = await api('/posts/' + index, { world, agent }, { method: 'DELETE' });
                    onChanged(json.posts);
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-card' },
                    h('textarea', {
                        className: 'zw-text', style: { minHeight: 72 },
                        placeholder: '替她写一条说说。',
                        value: draft, maxLength: 4000,
                        onChange: (e) => setDraft(e.target.value),
                    }),
                    h('div', { className: 'zw-bar' },
                        h('span', { className: 'zw-meta' }, `${draft.length} / 4000`),
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !draft.trim() }, busy ? '发布中…' : '发布'))),
                error ? h('p', { className: 'zw-error' }, error) : null,
                posts.length === 0
                    ? h('p', { className: 'zw-meta' }, '还没有说说。')
                    : h('div', { className: 'zw-list' }, posts.map((item) => h('div', { key: item.index, className: 'zw-post' },
                        h('p', { className: 'zw-pre' }, item.text),
                        h('div', { className: 'zw-row' },
                            h('span', { className: 'zw-meta' }, fmt(item.at) + (item.source ? ` · ${item.source}` : '')),
                            h('button', { className: 'zw-btn', onClick: () => remove(item.index) }, '删除'))))));
        }

        function AgentModel({ world, agent, models, meta, onSaved }) {
            const initial = meta && meta.model ? meta.model.provider + '::' + meta.model.model : '';
            const [choice, setChoice] = React.useState(initial);
            const [busy, setBusy] = React.useState(false);
            React.useEffect(() => { setChoice(initial); }, [initial]);
            const save = async () => {
                const [provider, model] = choice.split('::');
                if (!provider || !model) return;
                setBusy(true);
                try {
                    await post('/agent-model', { world, agent, provider, model });
                    onSaved && onSaved();
                } catch (e) {
                    window.alert(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-meta', style: { wordBreak: 'break-all' } },
                    meta && meta.model ? `${meta.model.provider} / ${meta.model.model}` : '未指定（用全局默认）'),
                h('div', { className: 'zw-bar' },
                    h('select', { className: 'zw-input', style: { flex: '1 1 180px' }, value: choice, onChange: (e) => setChoice(e.target.value) },
                        h('option', { value: '' }, '用全局默认'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                    h('button', { className: 'zw-btn', onClick: save, disabled: busy || !choice }, busy ? '保存中…' : '保存')));
        }

        function DirBrowser({ onPick, onClose }) {
            const [data, setData] = React.useState(null);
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
                    setData(await api('/browse', params));
                } catch (e) {
                    setError(String(e.message || e));
                }
            };
            React.useEffect(() => { load('', true); }, []);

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
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw-overlay', onClick: onClose },
                h('div', { className: 'zw-modal', onClick: (e) => e.stopPropagation() },
                    h('div', { className: 'zw-modal-head' }, '选择文件夹',
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: onClose }, '✕')),
                    h('div', { className: 'zw-bar', style: { padding: '10px 16px', borderBottom: '1px solid var(--line)' } },
                        h('button', { className: 'zw-btn', onClick: () => data && data.parent && load(data.parent), disabled: !data || !data.parent }, '↑ 上一级'),
                        h('span', { className: 'zw-meta', style: { fontFamily: 'ui-monospace, Consolas, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: data ? data.path : '' }, data ? data.path : '读取中…')),
                    h('div', { className: 'zw-bar', style: { padding: '8px 16px', borderBottom: '1px solid var(--line)' } },
                        ((data && data.drives) || []).map((d) => h('button', { key: d, className: 'zw-btn', onClick: () => load(d) }, d)),
                        data && data.home ? h('button', { className: 'zw-btn', onClick: () => load(data.home) }, '主目录') : null,
                        h('label', { className: 'zw-meta', style: { marginLeft: 'auto', display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: showHidden, onChange: (e) => { const v = e.target.checked; setShowHidden(v); load(data && data.path, v); } }),
                            '显示隐藏')),
                    h('div', { className: 'zw-modal-body' },
                        error ? h('p', { className: 'zw-error', style: { padding: '6px 8px' } }, error) : null,
                        ((data && data.entries) || []).map((name) => h('div', {
                            key: name,
                            className: 'zw-folder',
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
                                h('button', { className: 'zw-btn primary', onClick: () => data && onPick(data.path), disabled: !data }, '用这个目录')))));
        }

        function Setup({ onDone }) {
            const [root, setRoot] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [browsing, setBrowsing] = React.useState(false);
            const [models, setModels] = React.useState([]);
            const [selected, setSelected] = React.useState('');

            React.useEffect(() => {
                api('/config').then((c) => {
                    setRoot(c.suggestion || '');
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
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw' },
                h('style', null, CSS),
                h('div', { className: 'zw-hero' },
                    h('div', null,
                        h('div', { className: 'zw-eyebrow' }, 'THE WORLD'),
                        h('h2', { className: 'zw-title' }, '先指定世界根目录'),
                        h('div', { className: 'zw-state' }, h('span', { className: 'zw-dot' }), '目录之外的路径一律不碰'))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '根目录'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, value: root, placeholder: '点「浏览…」选一个文件夹', onChange: (e) => setRoot(e.target.value) }),
                        h('button', { className: 'zw-btn', onClick: () => setBrowsing(true) }, '浏览…')),
                    h('div', { className: 'zw-label' }, '默认模型'),
                    h('select', { className: 'zw-input', value: selected, onChange: (e) => setSelected(e.target.value) },
                        h('option', { value: '' }, '跟随部署默认（可能不可用）'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !root.trim() }, busy ? '创建中…' : '使用这个目录'),
                        h('span', { className: 'zw-meta' }, '目录不存在会自动创建')),
                    error ? h('p', { className: 'zw-error' }, error) : null),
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
                    onDone && onDone();
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw' },
                h('style', null, CSS),
                h('div', { className: 'zw-bar' }, onCancel ? h('button', { className: 'zw-btn', onClick: onCancel }, '← 返回') : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '新建世界'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '世界 id', value: id, onChange: (e) => setId(e.target.value) }),
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '显示名', value: name, onChange: (e) => setName(e.target.value) })),
                    h('div', { className: 'zw-meta' }, '顺便建第一个角色（可留空）'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '角色 id', value: agentId, onChange: (e) => setAgentId(e.target.value) }),
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '角色名', value: agentName, onChange: (e) => setAgentName(e.target.value) })),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建世界')),
                    error ? h('p', { className: 'zw-error' }, error) : null,
                    result && result.agent ? h('p', { className: 'zw-meta' }, `角色 ${result.agent.name} 已建好，token 只显示一次：${result.agent.token}`) : null));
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
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '新建角色'),
                h('div', { className: 'zw-bar' },
                    h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: 'id（小写字母/数字/-）', value: id, onChange: (e) => setId(e.target.value) }),
                    h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '显示名', value: name, onChange: (e) => setName(e.target.value) })),
                h('select', { className: 'zw-input', value: modelChoice, onChange: (e) => setModelChoice(e.target.value) },
                    h('option', { value: '' }, '模型：用全局默认'),
                    models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                h('div', { className: 'zw-bar' },
                    h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建')),
                error ? h('p', { className: 'zw-error' }, error) : null,
                result ? h('p', { className: 'zw-meta' }, `已创建 ${result.agent.name}。token 只显示一次：${result.token}`) : null);
        }

        /** 角色视图：概览 / 她是谁 / 世界 / 记录 / 相册 / 说说 / 笔记 */
        function ModalFile({ world, scope, agent, path, readOnly, onClose }) {
            const [text, setText] = React.useState(null);
            const [error, setError] = React.useState('');
            React.useEffect(() => {
                api('/file', { world, scope, agent, path }).then(
                    (json) => setText(json.text || ''),
                    (e) => setError(String(e.message || e)),
                );
            }, [world, scope, agent, path]);
            return h('div', { className: 'zw-overlay', onClick: onClose },
                h('div', { className: 'zw-modal', onClick: (e) => e.stopPropagation() },
                    h('div', { className: 'zw-modal-head' }, path,
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: onClose }, '✕')),
                    h('div', { className: 'zw-modal-body', style: { padding: 16 } },
                        error ? h('p', { className: 'zw-error' }, error) : null,
                        readOnly
                            ? (text === null ? h('p', { className: 'zw-meta' }, '读取中…') : h('p', { className: 'zw-pre' }, text))
                            : h(Editor, { world, scope, agent, file: { path, name: path } }))));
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
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            const showPreview = async () => {
                try {
                    const json = await api('/persona', { world, agent });
                    setRendered(json.text || '');
                    setPreview((v) => !v);
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: 'zw-meta' }, '分层人设：存 persona.json，渲染成 persona.md，注入系统提示'),
                    h('span', { className: 'zw-spacer' }),
                    savedAt ? h('span', { className: 'zw-meta' }, '已保存 ' + savedAt) : null,
                    h('button', { className: 'zw-btn', onClick: showPreview }, preview ? '收起预览' : '预览渲染结果'),
                    h('button', { className: 'zw-btn primary', onClick: save, disabled: busy }, busy ? '保存中…' : '保存')),
                error ? h('p', { className: 'zw-error' }, error) : null,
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
                            value: state.fields[layer.key] || '',
                            onChange: (e) => setField(layer.key, e.target.value),
                        })
                        : h('textarea', {
                            className: 'zw-text',
                            style: { minHeight: 22 + layer.rows * 22 },
                            value: state.fields[layer.key] || '',
                            spellCheck: false,
                            onChange: (e) => setField(layer.key, e.target.value),
                        }))));
        }

        function AgentView({ world, agent, agentData, models, tab, onRefresh, setError, onOpenFile, onDelete }) {
            const [diaryText, setDiaryText] = React.useState(null);
            React.useEffect(() => { setDiaryText(null); }, [tab, diaryText === null ? 0 : 1]);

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
                            h(Kv, { k: '会话', v: session && session.valid ? session.id.slice(0, 18) + '…' : (session && session.id ? '失效：' + session.reason : '未创建') })),
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '内容'),
                            h(Kv, { k: '说说', v: agentData.posts.length }),
                            h(Kv, { k: '日记', v: agentData.diary.length }),
                            h(Kv, { k: '相册', v: agentData.photos }),
                            h(Kv, { k: '笔记 & 投稿', v: files.length }))),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '模型'),
                        h(AgentModel, { world, agent, models, meta: agentData.meta, onSaved: onRefresh })),
                    agentData.meta.wakeError ? h('p', { className: 'zw-error' }, '上次唤醒失败：' + agentData.meta.wakeError) : null,
                    session && session.valid
                        ? null
                        : h('div', { className: 'zw-empty' },
                            h('h3', null, '她还没有住进来'),
                            h('div', null, '点右上角的「唤醒」'),
                            h('ol', { className: 'zw-steps' },
                                h('li', null, h('span', { className: 'zw-step-no' }, '1'), '建会话，并挂进她的工作区'),
                                h('li', null, h('span', { className: 'zw-step-no' }, '2'), '她会在会话里第一次开口'),
                                h('li', null, h('span', { className: 'zw-step-no' }, '3'), '之后在「她是谁」里补全人设'))),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '删除'),
                        h('div', { className: 'zw-meta' }, '家目录会移到 trash（可恢复），token 会被删掉；DSH 里的会话记录不动。'),
                        h('div', { className: 'zw-bar' },
                            h('button', { className: 'zw-btn', onClick: () => onDelete(agent) }, '删除角色'))));
            }

            if (tab === 'who') {
                return h(PersonaForm, { world, agent });
            }

            if (tab === 'prompt') {
                return h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界（她的视角）'),
                    h('div', { className: 'zw-meta' }, '她看到的规则、地名、人物——会写进系统提示'),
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
                    files: agentData.diary.map((d) => ({ path: d.date, date: d.date, bytes: d.bytes })),
                    empty: '还没有日记。',
                    onOpen: async (f) => {
                        try {
                            const json = await api('/diary', { world, agent, date: f.date });
                            setDiaryText({ date: f.date, text: json.text });
                        } catch (e) { setError(String(e.message || e)); }
                    },
                });
            }

            if (tab === 'album') return h(Album, { photos: agentData.album || [], world, scope: 'agent', agent });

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

        /** 世界视图：概览 / 设定 / 房间 / 相册 / 成员 */
        function WorldView({ world, worldData, models, modelChoice, setModelChoice, tab, onRefresh, setError, onOpenFile }) {
            if (!worldData) return h('p', { className: 'zw-meta' }, '读取中…');

            if (tab === 'overview') {
                return h('div', { className: 'zw-pane' },
                    h('div', { className: 'zw-grid' },
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '世界'),
                            h(Kv, { k: '名字', v: worldData.name }),
                            h(Kv, { k: 'id', v: worldData.id }),
                            h(Kv, { k: '创建于', v: fmt(worldData.createdAt) })),
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '内容'),
                            h(Kv, { k: '角色', v: (worldData.agents || []).length }),
                            h(Kv, { k: '设定文件', v: (worldData.lore || []).length }),
                            h(Kv, { k: '房间自述', v: (worldData.roomDocs || []).length }),
                            h(Kv, { k: '公共图片', v: worldData.photos }))),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '默认模型'),
                        h('div', { className: 'zw-meta' }, modelChoice ? modelChoice.replace('::', ' / ') : '跟随部署默认'),
                        h('div', { className: 'zw-bar' },
                            h('select', { className: 'zw-input', style: { flex: '1 1 180px' }, value: modelChoice, onChange: (e) => setModelChoice(e.target.value) },
                                h('option', { value: '' }, '跟随部署默认'),
                                models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                            h('button', {
                                className: 'zw-btn',
                                onClick: async () => {
                                    const [provider, model] = modelChoice.split('::');
                                    if (!provider || !model) return;
                                    try { await post('/config/model', { provider, model }); onRefresh(); } catch (e) { setError(String(e.message || e)); }
                                },
                            }, '保存'))));
            }

            const fileList = (group, empty) => h(FileList, {
                files: (worldData.lore || []).concat(worldData.roomDocs || []).filter((f) => f.group === group),
                empty,
                onOpen: (f) => onOpenFile({ scope: 'world', path: f.path, readOnly: true }),
            });

            if (tab === 'lore') return fileList('lore', '还没有设定文件。');
            if (tab === 'room') return fileList('room', '房间里还没有 md。');
            if (tab === 'album') return h(Album, { photos: worldData.album || [], world, scope: 'world' });
            return h('div', { className: 'zw-pane' },
                h(NewAgent, { world, models, onCreated: onRefresh }),
                h(FileList, {
                    files: (worldData.agents || []).map((a) => ({ path: a.id, name: a.name, bytes: '' })),
                    empty: '没有角色。',
                    onOpen: (f) => onRefresh(f.path),
                }));
        }

        function Page() {
            const [config, setConfig] = React.useState(null);
            const [worlds, setWorlds] = React.useState([]);
            const [world, setWorld] = React.useState('');
            const [worldData, setWorldData] = React.useState(null);
            const [agent, setAgent] = React.useState('');
            const [agentData, setAgentData] = React.useState(null);
            const [models, setModels] = React.useState([]);
            const [modelChoice, setModelChoice] = React.useState('');
            const [tab, setTab] = React.useState('overview');
            const [error, setError] = React.useState('');
            const [loading, setLoading] = React.useState(true);
            const [screen, setScreen] = React.useState('');
            const [pendingAgent, setPendingAgent] = React.useState('');
            const [waking, setWaking] = React.useState(false);
            const [worldBusy, setWorldBusy] = React.useState(false);
            const [openFile, setOpenFile] = React.useState(null);

            const loadAll = React.useCallback(async () => {
                setError('');
                try {
                    const cfg = await api('/config');
                    setConfig(cfg);
                    if (cfg.model) setModelChoice(cfg.model.provider + '::' + cfg.model.model);
                    api('/models').then((m) => setModels(m.models || []), () => {});
                    if (!cfg.configured) { setLoading(false); return; }
                    const json = await api('/worlds');
                    setWorlds(json.worlds || []);
                    const target = json.worlds && json.worlds[0];
                    if (!target) { setWorld(''); setWorldData(null); setLoading(false); return; }
                    setWorld(target.id);
                    setWorldData(await api('/world', { world: target.id }));
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setLoading(false);
                }
            }, []);

            React.useEffect(() => { loadAll(); }, [loadAll]);

            const openWorld = async (id) => {
                setAgent(''); setAgentData(null); setTab('overview'); setWorld(id);
                try { setWorldData(await api('/world', { world: id })); }
                catch (e) { setError(String(e.message || e)); }
            };

            const openAgent = async (id) => {
                setAgent(id); setAgentData(null); setTab('overview');
                try { setAgentData(await api('/agent', { world, agent: id })); }
                catch (e) { setError(String(e.message || e)); }
            };

            const refreshAgent = async () => {
                if (!agent) return;
                try { setAgentData(await api('/agent', { world, agent })); }
                catch (e) { setError(String(e.message || e)); }
            };

            const wake = async () => {
                if (!agent || waking) return;
                setWaking(true);
                try {
                    const json = await post('/agent-session', { world, agent });
                    await refreshAgent();
                    if (!json.woke) setError('唤醒没有产生事件：' + (json.error || 'unknown'));
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setWaking(false);
                }
            };

            const stop = async () => {
                try {
                    await post('/agent-stop', { world, agent });
                    await refreshAgent();
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            const startWorld = async () => {
                setWorldBusy(true);
                try {
                    const json = await post('/world-start', { world });
                    const total = (json.results || []).reduce((sum, item) => sum + (item.woke || 0), 0);
                    setWorldData(await api('/world', { world }));
                    if (total === 0)
                        setError('这次没有唤醒任何会话（看服务端日志）');
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setWorldBusy(false);
                }
            };

            const stopWorld = async () => {
                setWorldBusy(true);
                try {
                    await post('/world-stop', { world });
                    setWorldData(await api('/world', { world }));
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setWorldBusy(false);
                }
            };

            const deleteAgent = async (id) => {
                if (!window.confirm(`删除角色「${id}」？家目录会移到 trash，token 会删掉。`)) return;
                try {
                    await api('/agent', { world, agent: id, confirm: id }, { method: 'DELETE' });
                    setAgent(''); setAgentData(null); setTab('overview');
                    setWorldData(await api('/world', { world }));
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            React.useEffect(() => {
                if (!agent) return undefined;
                const timer = setInterval(() => { refreshAgent(); }, 4000);
                return () => clearInterval(timer);
            }, [agent, world]);

            if (loading) return h('p', { className: 'zw-meta' }, '读取中…');

            if (!config || !config.configured) {
                return h(Setup, { onDone: () => { setLoading(true); loadAll(); } });
            }

            if (screen === 'new-world') {
                return h(CreateWorld, { onCancel: () => setScreen(''), onDone: async () => { setScreen(''); setLoading(true); await loadAll(); } });
            }

            if (error) {
                return h('div', { className: 'zw' },
                    h('style', null, CSS),
                    h('p', { className: 'zw-error' }, '出错了：' + error),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: () => { setError(''); setLoading(true); loadAll(); } }, '重试'),
                        h('button', { className: 'zw-btn', onClick: () => setScreen('root') }, '改根目录')));
            }

            if (!worldData) {
                return h('div', { className: 'zw' },
                    h('style', null, CSS),
                    h(CreateWorld, { onDone: async () => { setLoading(true); await loadAll(); } }));
            }

            const agentMeta = (worldData.agents || []).find((a) => a.id === agent);
            const accent = (agentMeta && agentMeta.color) || '#c49a52';
            const session = agentData && agentData.session;
            const tabs = agent
                ? [['overview', '概览'], ['who', '她是谁'], ['prompt', '世界'], ['diary', '记录'], ['album', '相册'], ['posts', '说说'], ['files', '笔记']]
                : [['overview', '概览'], ['lore', '设定'], ['room', '房间'], ['album', '相册'], ['members', '成员']];

            const eyebrow = agent ? `AGENT · ${String(agent).toUpperCase()}` : `WORLD · ${String(worldData.id).toUpperCase()}`;
            const title = agent ? (agentMeta ? agentMeta.name : agent) : worldData.name;
            const state = agent
                ? ((session && session.valid) ? '已关联会话' : '还没有会话') + (agentData && agentData.meta && agentData.meta.woke ? ' · 已唤醒过' : '')
                : ((worldData.state === 'running' ? '运行中 · ' : '已停止 · ') + `${(worldData.agents || []).length} 个角色 · ${(worldData.roomDocs || []).length} 个房间文件`);
            const live = agent ? Boolean(session && session.valid) : worldData.state === 'running';

            return h('div', { className: 'zw', style: { '--accent': accent } },
                h('style', null, CSS),
                h('div', { className: 'zw-hero' },
                    h('div', null,
                        h('div', { className: 'zw-eyebrow' }, eyebrow),
                        h('h2', { className: 'zw-title' }, title),
                        h('div', { className: 'zw-state' },
                            h('span', { className: 'zw-dot' + (live ? ' on' : '') }),
                            state)),
                    agent
                        ? ((session && session.running)
                            ? h('button', { className: 'zw-power ghost', onClick: stop }, '停止')
                            : h('button', { className: 'zw-power', onClick: wake, disabled: waking },
                                waking ? '唤醒中…' : ((session && session.valid) ? '再唤醒' : '唤醒')))
                        : ((worldData.state === 'running')
                            ? h('button', { className: 'zw-power ghost', onClick: stopWorld, disabled: worldBusy }, worldBusy ? '停止中…' : '停止')
                            : h('button', { className: 'zw-power', onClick: startWorld, disabled: worldBusy }, worldBusy ? '启动中…' : '开始'))),
                h('div', { className: 'zw-bar' },
                    (worldData.agents || []).map((a) => h('button', {
                        key: a.id,
                        className: 'zw-btn',
                        style: agent === a.id ? { borderColor: a.color, color: a.color } : undefined,
                        onClick: () => openAgent(a.id),
                    }, a.name)),
                    h('span', { className: 'zw-spacer' }),
                    h('button', { className: 'zw-btn', onClick: () => { setAgent(''); setAgentData(null); setTab('overview'); } }, '← 世界'),
                    h('button', { className: 'zw-btn', onClick: () => setScreen('new-world') }, '＋ 世界'),
                    h('button', { className: 'zw-btn', onClick: () => { setLoading(true); loadAll(); } }, '刷新')),
                h('div', { className: 'zw-tabs' },
                    tabs.map(([id, label]) => h('button', {
                        key: id,
                        className: 'zw-tab' + (tab === id ? ' on' : ''),
                        onClick: () => setTab(id),
                    }, label))),
                agent
                    ? h(AgentView, {
                        world, agent, agentData, models, tab, setError,
                        onRefresh: refreshAgent,
                        onOpenFile: setOpenFile,
                        onDelete: deleteAgent,
                    })
                    : h(WorldView, {
                        world, worldData, models, modelChoice, setModelChoice, tab, setError,
                        onOpenFile: setOpenFile,
                        onRefresh: async (target) => {
                            if (typeof target === 'string') { await openAgent(target); return; }
                            setWorldData(await api('/world', { world }));
                        },
                    }),
                openFile
                    ? h(ModalFile, {
                        world, scope: openFile.scope, agent: openFile.agent || agent,
                        path: openFile.path, readOnly: openFile.readOnly,
                        onClose: () => setOpenFile(null),
                    })
                    : null);
        }

        const exports = { inject: ['slots'] };
        Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
        exports.apply = function (ctx) {
            ctx.slots.inject('settings.section', function () {
                return ctx.slots.register({ name: 'settings.section', id: 'zawaluduo', order: 29, label: 'THE WORLD' }, function () { return h(Page); });
            });
        };
        return exports;
    },
});
