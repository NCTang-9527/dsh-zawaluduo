/**
 * THE WORLD · Client 半边（v2 结构）
 *
 * 两级导航：世界（设定/房间/相册/成员）→ 角色（概览/人设/提示词/记录/相册/说说/笔记）。
 */
window.__ModuleLoader__.load({
    id: 'dsh-zawaluduo',
    factory(require) {
        const React = require('react');
        const h = React.createElement;

        const BORDER = '1px solid var(--dsw-alias-border, rgba(127,127,127,0.28))';
        const MUTED = 'var(--dsw-alias-text-secondary, rgba(127,127,127,0.9))';
        const CARD = 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.06))';
        const ACCENT = 'var(--dsw-alias-accent, #3b82f6)';

        const styles = {
            wrap: { display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 0 24px' },
            bar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
            tab: (active) => ({
                padding: '7px 1px 6px', borderRadius: 0, cursor: 'pointer', fontSize: 13,
                border: 'none', background: 'transparent', color: 'inherit',
                borderBottom: active ? '2px solid currentColor' : '2px solid transparent',
                fontWeight: active ? 600 : 400, marginRight: 16,
            }),
            chip: (active, color) => ({
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 999,
                cursor: 'pointer', fontSize: 12.5, border: active ? `1px solid ${color || ACCENT}` : BORDER,
                background: active ? 'var(--dsw-alias-bg-selected, rgba(59,130,246,0.12))' : 'transparent',
                color: 'inherit', fontWeight: active ? 600 : 400,
            }),
            dot: (color) => ({ width: 8, height: 8, borderRadius: 999, background: color, display: 'inline-block' }),
            meta: { color: MUTED, fontSize: 12 },
            card: { border: BORDER, borderRadius: 10, background: CARD, padding: '12px 14px', minWidth: 0, boxSizing: 'border-box' },
            cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 },
            kv: { display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5, padding: '3px 0' },
            pre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.7, fontSize: 13, margin: 0, fontFamily: 'inherit' },
            empty: { color: MUTED, fontSize: 12.5, padding: '10px 0' },
            button: { border: BORDER, background: 'transparent', color: 'inherit', borderRadius: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12 },
            primary: { border: `1px solid ${ACCENT}`, background: ACCENT, color: '#fff', borderRadius: 8, padding: '5px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 },
            danger: { border: BORDER, background: 'transparent', color: MUTED, borderRadius: 8, padding: '2px 8px', cursor: 'pointer', fontSize: 11.5 },
            textarea: {
                width: '100%', minHeight: 70, resize: 'vertical', fontSize: 13, lineHeight: 1.65,
                border: BORDER, borderRadius: 8, background: 'transparent', color: 'inherit',
                padding: '8px 10px', fontFamily: 'inherit', boxSizing: 'border-box',
            },
            input: { fontSize: 12.5, border: BORDER, borderRadius: 8, background: 'transparent', color: 'inherit', padding: '4px 8px', fontFamily: 'inherit' },
            error: { color: '#dc2626', fontSize: 12 },
            grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 8 },
            thumb: { width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: 8, border: BORDER, display: 'block' },
            row: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' },
            item: { border: BORDER, borderRadius: 10, padding: '10px 12px', marginBottom: 8 },
        };

        function sectionTitle(accent) {
            return { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 650, marginBottom: 2 };
        }

        function qs(params) {
            return Object.entries(params)
                .filter(([, v]) => v !== undefined && v !== '')
                .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
                .join('&');
        }

        function api(path, params, options) {
            const query = qs(params || {});
            const url = `/dsh-zawaluduo${path}${query ? '?' + query : ''}`;
            return fetch(url, { headers: { accept: 'application/json' }, ...(options || {}) }).then((res) => {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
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
            return h('div', { style: styles.kv }, h('span', { style: styles.meta }, k), h('span', null, String(v ?? '—')));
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
                api('/file', { world, scope, agent, path: file.path }).then(
                    (json) => { if (alive) setState({ loading: false, text: json.text }); },
                    (e) => { if (alive) setState({ loading: false, text: '' }), setError(String(e.message || e)); },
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

            if (state.loading) return h('p', { style: styles.empty }, '读取中…');
            if (file.readOnly) {
                return h('div', null,
                    h('div', { style: styles.bar }, h('span', { style: styles.meta }, file.path)),
                    h('div', { style: { ...styles.card, marginTop: 8 } }, h('pre', { style: styles.pre }, state.text)));
            }
            return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                h('div', { style: styles.bar },
                    h('span', { style: styles.meta }, file.path),
                    h('span', { style: styles.meta }, `${state.text.length} 字符`),
                    h('button', { style: styles.primary, onClick: save, disabled: busy || !dirty }, busy ? '保存中…' : '保存'),
                    dirty ? h('span', { style: styles.meta }, '有未保存的修改') : null),
                h('textarea', {
                    style: { ...styles.textarea, minHeight: 380 },
                    value: state.text,
                    onChange: (e) => { setState({ loading: false, text: e.target.value }); setDirty(true); },
                    spellCheck: false,
                }),
                error ? h('p', { style: styles.error }, error) : null);
        }

        function FileList({ files, onOpen, emptyText }) {
            if (!files.length) return h('p', { style: styles.empty }, emptyText);
            return h('div', null, files.map((f) => h('div', { key: f.path, style: { ...styles.item, cursor: 'pointer' }, onClick: () => onOpen(f) },
                h('div', { style: styles.row },
                    h('span', null, f.path),
                    h('span', { style: styles.meta }, `${f.bytes} 字节`)))));
        }

        function Album({ photos, world, scope, agent }) {
            if (!photos.length) return h('p', { style: styles.empty }, '还没有图片。');
            const href = (p) => `/dsh-zawaluduo/photo?${qs({ world, scope, agent, path: p.rel })}`;
            return h('div', { style: styles.grid }, photos.map((p) => h('a', {
                key: p.rel, href: href(p), target: '_blank', rel: 'noreferrer', title: p.name,
            }, h('img', { src: href(p), alt: p.name, style: styles.thumb, loading: 'lazy' }))));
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
                    const json = await api('/posts', { world, agent }, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ text }),
                    });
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

            return h('div', null,
                h('div', { style: { ...styles.card, marginBottom: 12 } },
                    h('textarea', {
                        style: styles.textarea,
                        placeholder: '替她写一条说说。',
                        value: draft,
                        onChange: (e) => setDraft(e.target.value),
                        maxLength: 4000,
                    }),
                    h('div', { style: { ...styles.bar, marginTop: 8, justifyContent: 'space-between' } },
                        h('span', { style: styles.meta }, `${draft.length} / 4000`),
                        h('button', { style: styles.primary, onClick: submit, disabled: busy || !draft.trim() }, busy ? '发布中…' : '发布'))),
                error ? h('p', { style: styles.error }, error) : null,
                posts.length === 0
                    ? h('p', { style: styles.empty }, '还没有说说。')
                    : posts.map((post) => h('div', { key: post.index, style: styles.item },
                        h('p', { style: { ...styles.pre, marginBottom: 6 } }, post.text),
                        h('div', { style: styles.row },
                            h('span', { style: styles.meta }, fmt(post.at) + (post.source ? ` · ${post.source}` : '')),
                            h('button', { style: styles.danger, onClick: () => remove(post.index) }, '删除')))));
        }

        function FolderIcon() {
            return h('svg', {
                viewBox: '0 0 20 20', width: 16, height: 16, 'aria-hidden': true,
                style: { flex: 'none', opacity: 0.7 },
            }, h('path', {
                d: 'M2.5 5.6c0-.8.7-1.5 1.5-1.5h3.4l1.5 1.7h7.1c.8 0 1.5.7 1.5 1.5v7.1c0 .8-.7 1.5-1.5 1.5H4c-.8 0-1.5-.7-1.5-1.5V5.6z',
                fill: 'none', stroke: 'currentColor', strokeWidth: 1.25, strokeLinejoin: 'round',
            }));
        }

        function joinPath(base, name) {
            if (!base)
                return name;
            const sep = base.includes('\\') ? '\\' : '/';
            return base.endsWith(sep) ? base + name : base + sep + name;
        }

        function DirBrowser({ onPick, onClose }) {
            const [data, setData] = React.useState(null);
            const [error, setError] = React.useState('');
            const [creating, setCreating] = React.useState(false);
            const [newName, setNewName] = React.useState('');
            const [busy, setBusy] = React.useState(false);

            const [showHidden, setShowHidden] = React.useState(true);

            const load = async (target, hidden) => {
                const useHidden = hidden === undefined ? showHidden : hidden;
                setError('');
                try {
                    setData(await api('/browse', { ...(target ? { path: target } : {}), hidden: useHidden ? '1' : '0' }));
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            React.useEffect(() => { load('', true); }, []);

            const createFolder = async () => {
                const name = newName.trim();
                if (!name || busy || !data) return;
                setBusy(true); setError('');
                try {
                    const res = await fetch('/dsh-zawaluduo/browse/mkdir', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ path: data.path, name }),
                    });
                    const json = await res.json();
                    if (!res.ok) throw new Error(json.message || json.error || '创建失败');
                    setCreating(false); setNewName('');
                    await load(json.path);
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            const overlay = {
                position: 'fixed', inset: 0, zIndex: 1000,
                background: 'rgba(15, 18, 24, 0.42)',
                backdropFilter: 'blur(3px)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
            };
            const panel = {
                background: 'var(--dsw-alias-bg, #fff)', color: 'inherit',
                borderRadius: 14, border: BORDER, width: 640, maxWidth: '100%',
                maxHeight: '78vh', display: 'flex', flexDirection: 'column',
                overflow: 'hidden', boxShadow: '0 24px 64px rgba(0,0,0,0.28)',
            };
            const iconButton = { border: 'none', background: 'transparent', color: MUTED, cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '4px 6px', borderRadius: 6 };
            const row = {
                display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px',
                borderRadius: 8, cursor: 'pointer', fontSize: 13,
            };

            return h('div', { style: overlay, onClick: onClose },
                h('div', { style: panel, onClick: (e) => e.stopPropagation() },
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: BORDER } },
                        h('div', { style: { fontSize: 14, fontWeight: 600 } }, '选择文件夹'),
                        h('button', { style: { ...iconButton, marginLeft: 'auto' }, onClick: onClose, title: '关闭' }, '✕')),
                    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', padding: '10px 16px', borderBottom: BORDER } },
                        h('button', { style: styles.button, onClick: () => data && data.parent && load(data.parent), disabled: !data || !data.parent }, '↑ 上一级'),
                        h('div', {
                            style: { flex: 1, minWidth: 0, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, color: MUTED, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                            title: data ? data.path : '',
                        }, data ? data.path : '读取中…')),
                    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', padding: '10px 16px', borderBottom: BORDER } },
                        (data && data.drives || []).map((d) => h('button', { key: d, style: styles.button, onClick: () => load(d) }, d)),
                        data && data.home ? h('button', { style: styles.button, onClick: () => load(data.home) }, '主目录') : null,
                        h('label', { style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: MUTED, marginLeft: 'auto', cursor: 'pointer' } },
                            h('input', {
                                type: 'checkbox', checked: showHidden,
                                onChange: (e) => { const next = e.target.checked; setShowHidden(next); load(data && data.path, next); },
                            }),
                            '显示隐藏')),
                    h('div', { style: { flex: 1, overflowY: 'auto', padding: '8px 10px' } },
                        error ? h('div', { style: { ...styles.error, padding: '8px 6px' } }, error) : null,
                        !error && data && data.entries.length === 0
                            ? h('div', { style: { ...styles.empty, padding: '14px 8px', textAlign: 'center' } }, '这个文件夹是空的')
                            : null,
                        (data && data.entries || []).map((name) => h('div', {
                            key: name, style: { ...row, opacity: name.startsWith('.') ? 0.62 : 1 },
                            onMouseEnter: (e) => { e.currentTarget.style.background = 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.08))'; },
                            onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                            onClick: () => load(joinPath(data.path, name)),
                        }, h(FolderIcon), h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name)))),
                    creating
                        ? h('div', { style: { display: 'flex', gap: 8, padding: '10px 16px', borderTop: BORDER } },
                            h('input', {
                                autoFocus: true,
                                style: { ...styles.input, flex: 1, padding: '7px 10px' },
                                placeholder: '新文件夹的名字',
                                value: newName,
                                onChange: (e) => setNewName(e.target.value),
                                onKeyDown: (e) => { if (e.key === 'Enter') createFolder(); if (e.key === 'Escape') setCreating(false); },
                            }),
                            h('button', { style: styles.primary, onClick: createFolder, disabled: busy || !newName.trim() }, busy ? '创建中…' : '创建'),
                            h('button', { style: styles.button, onClick: () => { setCreating(false); setNewName(''); } }, '取消'))
                        : null,
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderTop: BORDER } },
                        h('button', { style: styles.button, onClick: () => setCreating(true), disabled: !data }, '＋ 新建文件夹'),
                        h('span', { style: { ...styles.meta, marginLeft: 'auto' } }, '选中的目录将成为世界根目录'),
                        h('button', { style: styles.button, onClick: onClose }, '取消'),
                        h('button', { style: styles.primary, onClick: () => data && onPick(data.path), disabled: !data }, '用这个目录'))));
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
                    if (c.model)
                        setSelected(c.model.provider + '::' + c.model.model);
                }, () => {});
                api('/models').then((m) => setModels(m.models || []), () => {});
            }, []);

            const submit = async () => {
                if (!root.trim() || busy) return;
                setBusy(true); setError('');
                try {
                    const [provider, model] = selected.split('::');
                    await api('/config', {}, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            root: root.trim(),
                            ...(selected && provider && model ? { model: { provider, model } } : {}),
                        }),
                    });
                    onDone();
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            return h('div', { style: { maxWidth: 620, padding: '8px 0' } },
                h('div', { style: { ...styles.card, padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 14 } },
                    h('div', null,
                        h('div', { style: { fontSize: 16, fontWeight: 650, marginBottom: 6 } }, '先指定世界根目录'),
                        h('div', { style: { ...styles.meta, lineHeight: 1.7 } },
                            '她的世界、人设、说说、日记都会放在这里。即使只在一台电脑上使用，也需要你指定一次；这个目录之外的路径，插件不会碰。')),
                    h('div', { style: { display: 'flex', gap: 8 } },
                        h('input', {
                            style: { ...styles.input, flex: 1, padding: '9px 11px', fontSize: 13 },
                            value: root,
                            placeholder: '点「浏览…」选一个文件夹',
                            onChange: (e) => setRoot(e.target.value),
                        }),
                        h('button', { style: styles.button, onClick: () => setBrowsing(true) }, '浏览…')),
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                        h('span', { style: { ...styles.meta, minWidth: 64 } }, '默认模型'),
                        h('select', {
                            style: { ...styles.input, flex: 1, padding: '7px 10px' },
                            value: selected,
                            onChange: (e) => setSelected(e.target.value),
                        },
                            h('option', { value: '' }, '跟随部署默认（可能不可用）'),
                            models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model },
                                `${m.provider} / ${m.name || m.model}`)))),
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
                        h('button', { style: { ...styles.primary, padding: '7px 18px', fontSize: 13 }, onClick: submit, disabled: busy || !root.trim() }, busy ? '创建中…' : '使用这个目录'),
                        h('span', { style: styles.meta }, '目录不存在会自动创建')),
                    error ? h('div', { style: styles.error }, error) : null),
                browsing
                    ? h(DirBrowser, {
                        onPick: (picked) => { setRoot(picked); setBrowsing(false); },
                        onClose: () => setBrowsing(false),
                    })
                    : null);
        }

        function CreateWorld({ onDone }) {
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
                    const json = await api('/worlds', {}, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            id: id.trim(),
                            name: name.trim() || id.trim(),
                            agentId: agentId.trim(),
                            agentName: agentName.trim(),
                        }),
                    });
                    setResult(json);
                    onDone && onDone();
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            return h('div', { style: { ...styles.card, padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 620 } },
                h('div', null,
                    h('div', { style: { fontSize: 16, fontWeight: 650, marginBottom: 6 } }, '新建世界'),
                    h('div', { style: styles.meta }, '世界是共用的地方：设定、公共房间、公共相册。角色住在世界下面的各自家里。')),
                h('div', { style: { display: 'flex', gap: 8 } },
                    h('input', { style: { ...styles.input, flex: 1, padding: '8px 10px' }, placeholder: '世界 id（如 default）', value: id, onChange: (e) => setId(e.target.value) }),
                    h('input', { style: { ...styles.input, flex: 1, padding: '8px 10px' }, placeholder: '显示名', value: name, onChange: (e) => setName(e.target.value) })),
                h('div', { style: { ...styles.meta, marginTop: 4 } }, '顺便建第一个角色（可留空，之后在「成员」里建）'),
                h('div', { style: { display: 'flex', gap: 8 } },
                    h('input', { style: { ...styles.input, flex: 1, padding: '8px 10px' }, placeholder: '角色 id（如 jingjing）', value: agentId, onChange: (e) => setAgentId(e.target.value) }),
                    h('input', { style: { ...styles.input, flex: 1, padding: '8px 10px' }, placeholder: '角色名（如 鲸鲸）', value: agentName, onChange: (e) => setAgentName(e.target.value) })),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
                    h('button', { style: { ...styles.primary, padding: '7px 18px', fontSize: 13 }, onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建世界'),
                    error ? h('span', { style: styles.error }, error) : null),
                result && result.agent
                    ? h('div', { style: styles.item },
                        h('div', null, `角色 ${result.agent.name} 已建好`),
                        h('div', { style: styles.meta }, `token（只显示这一次）：${result.agent.token}`))
                    : null);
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
                    await api('/agent-model', {}, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ world, agent, provider, model }),
                    });
                    onSaved && onSaved();
                } catch (e) {
                    window.alert(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };
            return h('div', { style: { marginTop: 6, minWidth: 0 } },
                h('div', { style: { ...styles.meta, wordBreak: 'break-all' } }, '模型：' + (meta && meta.model ? `${meta.model.provider} / ${meta.model.model}` : '未指定（用全局默认）')),
                h('div', { style: { ...styles.bar, marginTop: 4 } },
                    h('select', { style: { ...styles.input, flex: '1 1 160px', minWidth: 0, maxWidth: '100%' }, value: choice, onChange: (e) => setChoice(e.target.value) },
                        h('option', { value: '' }, '用全局默认'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model },
                            `${m.provider} / ${m.name || m.model}`))),
                    h('button', { style: styles.button, onClick: save, disabled: busy || !choice }, busy ? '保存中…' : '保存')));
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
                    const json = await api('/agents', {}, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            world, id: id.trim(), name: name.trim() || id.trim(),
                            ...(provider && model ? { model: { provider, model } } : {}),
                        }),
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

            return h('div', { style: { ...styles.card, display: 'flex', flexDirection: 'column', gap: 8 } },
                h('div', { style: { ...styles.meta, fontWeight: 600 } }, '新建角色'),
                h('div', { style: styles.bar },
                    h('input', { style: { ...styles.input, flex: 1 }, placeholder: 'id（小写字母/数字/-）', value: id, onChange: (e) => setId(e.target.value) }),
                    h('input', { style: { ...styles.input, flex: 1 }, placeholder: '显示名', value: name, onChange: (e) => setName(e.target.value) }),
                    h('button', { style: styles.primary, onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建')),
                h('select', {
                    style: { ...styles.input, padding: '6px 8px' },
                    value: modelChoice,
                    onChange: (e) => setModelChoice(e.target.value),
                },
                    h('option', { value: '' }, '模型：用全局默认'),
                    models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model },
                        `${m.provider} / ${m.name || m.model}`))),
                error ? h('p', { style: styles.error }, error) : null,
                result
                    ? h('div', { style: { ...styles.item, borderColor: ACCENT } },
                        h('div', null, `已创建 ${result.agent.name}（${result.agent.id}）`),
                        h('div', { style: styles.meta }, `家：${result.home}`),
                        h('div', { style: styles.meta }, `token（只显示这一次）：${result.token}`),
                        h('div', { style: styles.meta }, result.sessionId ? `会话：${result.sessionId}` : '会话未自动创建（DSH 接口不可用），可手动新建并选 THE WORLD 预设'))
                    : null);
        }

        function Page() {
            const [worlds, setWorlds] = React.useState([]);
            const [world, setWorld] = React.useState('');
            const [worldData, setWorldData] = React.useState(null);
            const [agent, setAgent] = React.useState('');
            const [agentNames, setAgentNames] = React.useState([]);
            const [agentData, setAgentData] = React.useState(null);
            const [tab, setTab] = React.useState('overview');
            const [openFile, setOpenFile] = React.useState(null);
            const [error, setError] = React.useState('');
            const [loading, setLoading] = React.useState(true);
            const [config, setConfig] = React.useState(null);
            const [models, setModels] = React.useState([]);
            const [modelChoice, setModelChoice] = React.useState('');
            const [creatingWorld, setCreatingWorld] = React.useState(false);
            const [changingRoot, setChangingRoot] = React.useState(false);

            const changeRoot = async (picked) => {
                try {
                    await api('/config', {}, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ root: picked }),
                    });
                    setChangingRoot(false);
                    setAgent('');
                    setAgentData(null);
                    setWorldData(null);
                    await loadWorlds();
                } catch (e) {
                    setError(String(e.message || e));
                    setChangingRoot(false);
                }
            };

            const loadWorlds = React.useCallback(async () => {
                try {
                    const cfg = await api('/config');
                    setConfig(cfg);
                    if (cfg.model)
                        setModelChoice(cfg.model.provider + '::' + cfg.model.model);
                    api('/models').then((m) => setModels(m.models || []), () => {});
                    if (!cfg.configured) {
                        setLoading(false);
                        return;
                    }
                    const json = await api('/worlds');
                    setWorlds(json.worlds || []);
                    const first = (json.worlds || [])[0];
                    if (first) {
                        setWorld(first.id);
                        const w = await api('/world', { world: first.id });
                        setWorldData(w);
                        setAgentNames(w.agents || []);
                    } else {
                        setWorld('');
                        setWorldData(null);
                    }
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setLoading(false);
                }
            }, []);

            React.useEffect(() => { loadWorlds(); }, [loadWorlds]);

            const selectWorld = async (id) => {
                setWorld(id); setAgent(''); setAgentData(null); setTab('overview'); setOpenFile(null);
                try {
                    setWorldData(await api('/world', { world: id }));
                    setAgentNames((await api('/world', { world: id })).agents || []);
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            const selectAgent = async (id) => {
                setAgent(id); setTab('overview'); setOpenFile(null);
                try {
                    setAgentData(await api('/agent', { world, agent: id }));
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            if (loading) return h('p', { style: styles.empty }, '读取中…');
            if (!config || !config.configured) return h(Setup, { onDone: loadWorlds });
            if (error) return h('p', { style: styles.error }, '读不到世界：' + error);
            if (!worldData) {
                return h('div', { style: styles.wrap },
                    h('div', { style: styles.bar },
                        h('span', { style: { ...styles.meta, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 11.5 } }, '根目录 ' + (config.root || '')),
                        h('button', { style: styles.button, onClick: () => setChangingRoot(true) }, '更改根目录')),
                    h(CreateWorld, { onDone: loadWorlds }),
                    changingRoot ? h(DirBrowser, { onPick: changeRoot, onClose: () => setChangingRoot(false) }) : null);
            }
            if (creatingWorld) {
                return h('div', { style: styles.wrap },
                    h('div', { style: styles.bar },
                        h('button', { style: styles.button, onClick: () => setCreatingWorld(false) }, '← 返回')),
                    h(CreateWorld, { onDone: () => { setCreatingWorld(false); loadWorlds(); } }));
            }

            const worldTabs = [['overview', '概览'], ['lore', '设定'], ['room', '房间'], ['album', '相册'], ['members', '成员']];
            const agentTabs = [['overview', '概览'], ['who', '她是谁'], ['prompt', '世界'], ['diary', '记录'], ['album', '相册'], ['posts', '说说'], ['files', '笔记']];
            const tabs = agent ? agentTabs : worldTabs;
            const agentMeta = agentNames.find((a) => a.id === agent);
            const accent = (agentMeta && agentMeta.color) || ACCENT;

            const worldFile = (group) => (worldData.lore || []).concat(worldData.roomDocs || []).filter((f) => f.group === group);
            const agentFiles = (agentData && agentData.files) || [];

            return h('div', { style: styles.wrap },
                h('div', { style: styles.bar },
                    worlds.length > 1
                        ? h('select', { style: styles.input, value: world, onChange: (e) => selectWorld(e.target.value) },
                            worlds.map((w) => h('option', { key: w.id, value: w.id }, w.name || w.id)))
                        : h('span', { style: { ...styles.meta, fontWeight: 600 } }, worldData.name || world),
                    h('span', { style: styles.meta }, '|'),
                    h('span', { style: { ...styles.chip(!agent, ACCENT) }, onClick: () => { setAgent(''); setAgentData(null); setTab('overview'); setOpenFile(null); } }, '世界'),
                    agentNames.map((a) => h('span', {
                        key: a.id, style: styles.chip(agent === a.id, a.color),
                        onClick: () => selectAgent(a.id),
                    }, h('span', { style: styles.dot(a.color) }), a.name)),
                    h('button', { style: styles.button, onClick: () => setCreatingWorld(true) }, '＋ 世界'),
                    h('button', { style: styles.button, onClick: () => setChangingRoot(true) }, '更改根目录'),
                    h('button', { style: { ...styles.button, marginLeft: 'auto' }, onClick: loadWorlds }, '刷新'),
                    changingRoot ? h(DirBrowser, { onPick: changeRoot, onClose: () => setChangingRoot(false) }) : null),
                h('div', { style: styles.bar }, tabs.map(([id, label]) => h('button', {
                    key: id, style: { ...styles.tab(tab === id && !openFile), ...(tab === id && !openFile ? { color: accent } : {}) },
                    onClick: () => { setTab(id); setOpenFile(null); },
                }, label)),
                    agent ? h('span', { style: { ...styles.meta, marginLeft: 'auto' } }, `${agentMeta ? agentMeta.name : agent} · ${agentData ? (agentData.posts.length + ' 说说 · ' + agentData.diary.length + ' 日记') : ''}`) : null),
                openFile
                    ? h(Editor, { world, scope: openFile.scope, agent: openFile.agent, file: openFile })
                    : agent
                        ? (tab === 'overview' && agentData
                            ? h('div', { style: styles.cards },
                                h('div', { style: styles.card },
                                    h('div', { style: { ...styles.meta, marginBottom: 6 } }, '角色'),
                                    h(Kv, { k: '名字', v: agentData.meta.name || agent }),
                                    h(Kv, { k: 'id', v: agent }),
                                    h(Kv, { k: '颜色', v: agentData.meta.color }),
                                    h(Kv, { k: '创建于', v: fmt(agentData.meta.createdAt) }),
                                    h(Kv, { k: '会话', v: (agentData.session && agentData.session.valid) ? agentData.session.id.slice(0, 18) + '…（已关联）' : (agentData.session && agentData.session.id ? '失效：' + (agentData.session.reason || '—') : '未创建') }),
                                    h(Kv, { k: '唤醒', v: (agentData.session && agentData.session.valid) ? '已唤醒' : (agentData.meta.woke ? '曾唤醒过' : '未唤醒') }),
                                    agentData.meta.wakeError ? h('div', { style: styles.error }, '上次唤醒失败：' + agentData.meta.wakeError) : null,
                                    h(AgentModel, {
                                        world, agent, models, meta: agentData.meta,
                                        onSaved: async () => { setAgentData(await api('/agent', { world, agent })); },
                                    }),
                                    h('div', { style: { ...styles.bar, marginTop: 6 } },
                                        (agentData.session && agentData.session.valid)
                                            ? h('button', {
                                                style: styles.button,
                                                onClick: async () => {
                                                    try {
                                                        const json = await api('/agent-wake', {}, {
                                                            method: 'POST',
                                                            headers: { 'content-type': 'application/json' },
                                                            body: JSON.stringify({ world, agent }),
                                                        });
                                                        window.alert(json.ok ? '已再唤醒一次，去会话里看看' : '唤醒失败：' + (json.message || json.error || '未知'));
                                                    } catch (e) {
                                                        setError(String(e.message || e));
                                                    }
                                                },
                                            }, '再唤醒一次')
                                            : h('button', {
                                                style: styles.button,
                                                onClick: async () => {
                                                    try {
                                                        const json = await api('/agent-session', {}, {
                                                            method: 'POST',
                                                            headers: { 'content-type': 'application/json' },
                                                            body: JSON.stringify({ world, agent }),
                                                        });
                                                        setAgentData(await api('/agent', { world, agent }));
                                                        window.alert(json.sessionId ? '会话已创建并唤醒：' + json.sessionId : '创建失败：' + (json.error || '未知错误'));
                                                    } catch (e) {
                                                        setError(String(e.message || e));
                                                    }
                                                },
                                            }, '创建会话并唤醒'))),
                                h('div', { style: styles.card },
                                    h('div', { style: { ...styles.meta, marginBottom: 6 } }, '内容'),
                                    h(Kv, { k: '说说', v: agentData.posts.length }),
                                    h(Kv, { k: '日记', v: agentData.diary.length }),
                                    h(Kv, { k: '相册', v: agentData.photos }),
                                    h(Kv, { k: '笔记 & 投稿', v: agentData.files.filter((f) => f.group !== 'identity').length })))
                            : tab === 'who'
                                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 18 } },
                                    h('div', null,
                                        h('div', { style: sectionTitle(accent) }, h('span', { style: { ...styles.dot(accent), width: 3, height: 14, borderRadius: 2 } }), '她是谁'),
                                        h('div', { style: { ...styles.meta, marginBottom: 8 } }, '名字、称呼、一句话——用来介绍她自己'),
                                        h(Editor, { world, scope: 'agent', agent, file: { path: 'who.md', name: 'who.md' } })),
                                    h('div', null,
                                        h('div', { style: sectionTitle(accent) }, h('span', { style: { ...styles.dot(accent), width: 3, height: 14, borderRadius: 2 } }), '人设'),
                                        h('div', { style: { ...styles.meta, marginBottom: 8 } }, '性格、经历、说话方式——她怎么做事、怎么说话'),
                                        h(Editor, { world, scope: 'agent', agent, file: { path: 'persona.md', name: 'persona.md' } })))
                                : tab === 'prompt'
                                ? h('div', null,
                                    h('div', { style: sectionTitle(accent) }, h('span', { style: { ...styles.dot(accent), width: 3, height: 14, borderRadius: 2 } }), '世界（她的视角）'),
                                    h('div', { style: { ...styles.meta, marginBottom: 8 } }, '她看到的规则、地名、人物——会写进系统提示'),
                                    h(Editor, { world, scope: 'agent', agent, file: { path: 'prompt.md', name: 'prompt.md' } }))
                                    : tab === 'diary'
                                        ? (agentData && agentData.diary.length
                                            ? h('div', null, agentData.diary.map((d) => h('div', {
                                                key: d.date, style: { ...styles.item, cursor: 'pointer' },
                                                onClick: async () => {
                                                    try {
                                                        const json = await api('/diary', { world, agent, date: d.date });
                                                        setOpenFile({ path: `diary/${d.date}.md`, name: `${d.date}.md`, scope: 'agent', agent, readOnly: true, text: json.text });
                                                    } catch (e) { setError(String(e.message || e)); }
                                                },
                                            }, h('div', { style: styles.row },
                                                h('span', null, d.date),
                                                h('span', { style: styles.meta }, `${d.bytes} 字节`)))))
                                            : h('p', { style: styles.empty }, '还没有日记。'))
                                        : tab === 'album'
                                            ? (agentData && agentData.photos ? h('p', { style: styles.empty }, `相册有 ${agentData.photos} 张（v0.6 展示）`) : h('p', { style: styles.empty }, '还没有图片。'))
                                            : tab === 'posts'
                                                ? h(Timeline, { world, agent, posts: (agentData && agentData.posts) || [], onChanged: (posts) => setAgentData({ ...agentData, posts }) })
                                                : h(FileList, { files: agentFiles.filter((f) => f.group !== 'identity'), onOpen: (f) => setOpenFile({ ...f, scope: 'agent', agent }), emptyText: '没有笔记或投稿。' }))
                        : (tab === 'overview'
                            ? h('div', { style: styles.cards },
                                h('div', { style: styles.card },
                                    h('div', { style: { ...styles.meta, marginBottom: 6 } }, '世界'),
                                    h(Kv, { k: '名字', v: worldData.name }),
                                    h(Kv, { k: 'id', v: worldData.id }),
                                    h(Kv, { k: '创建于', v: fmt(worldData.createdAt) })),
                                h('div', { style: styles.card },
                                    h('div', { style: { ...styles.meta, marginBottom: 6 } }, '内容'),
                                    h(Kv, { k: '角色', v: (worldData.agents || []).length }),
                                    h(Kv, { k: '设定文件', v: (worldData.lore || []).length }),
                                    h(Kv, { k: '房间自述', v: (worldData.roomDocs || []).length }),
                                    h(Kv, { k: '公共图片', v: worldData.photos })),
                                h('div', { style: styles.card },
                                    h('div', { style: { ...styles.meta, marginBottom: 6 } }, '默认模型'),
                                    h('div', { style: styles.meta }, modelChoice ? modelChoice.replace('::', ' / ') : '跟随部署默认（可能是不可用的路由）'),
                                    h('div', { style: { ...styles.bar, marginTop: 6 } },
                                        h('select', {
                                            style: { ...styles.input, flex: '1 1 160px', minWidth: 0, maxWidth: '100%' },
                                            value: modelChoice,
                                            onChange: (e) => setModelChoice(e.target.value),
                                        },
                                            h('option', { value: '' }, '跟随部署默认'),
                                            models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model },
                                                `${m.provider} / ${m.name || m.model}`))),
                                        h('button', {
                                            style: styles.button,
                                            onClick: async () => {
                                                try {
                                                    const [provider, model] = modelChoice.split('::');
                                                    if (!provider || !model) {
                                                        setModelChoice('');
                                                        return;
                                                    }
                                                    await api('/config/model', {}, {
                                                        method: 'POST',
                                                        headers: { 'content-type': 'application/json' },
                                                        body: JSON.stringify({ provider, model }),
                                                    });
                                                    window.alert('已保存，新建角色会用这个模型');
                                                } catch (e) {
                                                    setError(String(e.message || e));
                                                }
                                            },
                                        }, '保存'))))
                            : tab === 'lore'
                                ? h(FileList, { files: worldFile('lore'), onOpen: (f) => setOpenFile({ ...f, scope: 'world' }), emptyText: '还没有设定文件。' })
                                : tab === 'room'
                                    ? h(FileList, { files: worldFile('room'), onOpen: (f) => setOpenFile({ ...f, scope: 'world' }), emptyText: '房间里还没有 md。' })
                                    : tab === 'album'
                                        ? h(Album, { photos: [], world, scope: 'world' })
                                        : h('div', null,
                                            h(NewAgent, { world, models, onCreated: () => selectWorld(world) }),
                                            h(FileList, { files: (worldData.agents || []).map((a) => ({ path: `homes/${a.id}`, name: a.name, bytes: '' })), onOpen: (f) => selectAgent(f.path.replace('homes/', '')), emptyText: '没有角色。' }))));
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
