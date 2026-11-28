/**
 * THE WORLD · Client 半边
 *
 * 世界控制台：概览 / 人设 / 世界提示词 / 记录 / 相册 / 房间 / 说说。
 * 人设、世界提示词、房间自述可编辑（写入前留 .bak）；说说可发可删；其余只读。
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
            wrap: { display: 'flex', flexDirection: 'column', gap: 14, padding: '4px 0 24px' },
            header: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
            bar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
            tab: (active) => ({
                padding: '6px 13px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
                border: active ? `1px solid ${ACCENT}` : BORDER,
                background: active ? 'var(--dsw-alias-bg-selected, rgba(59,130,246,0.12))' : 'transparent',
                color: 'inherit', fontWeight: active ? 600 : 400,
            }),
            meta: { color: MUTED, fontSize: 12.5 },
            card: { border: BORDER, borderRadius: 10, background: CARD, padding: '12px 14px' },
            cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 },
            kv: { display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '3px 0' },
            post: { border: BORDER, borderRadius: 10, padding: '12px 14px', marginBottom: 10 },
            row: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' },
            grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 8 },
            thumb: { width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: 8, border: BORDER, display: 'block' },
            pre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.7, fontSize: 13, margin: 0, fontFamily: 'inherit' },
            empty: { color: MUTED, fontSize: 13, padding: '12px 0' },
            button: { border: BORDER, background: 'transparent', color: 'inherit', borderRadius: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12.5 },
            primary: { border: `1px solid ${ACCENT}`, background: ACCENT, color: '#fff', borderRadius: 8, padding: '5px 14px', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 },
            danger: { border: BORDER, background: 'transparent', color: MUTED, borderRadius: 8, padding: '2px 8px', cursor: 'pointer', fontSize: 12 },
            textarea: {
                width: '100%', minHeight: 64, resize: 'vertical', fontSize: 13, lineHeight: 1.65,
                border: BORDER, borderRadius: 8, background: 'transparent', color: 'inherit',
                padding: '8px 10px', fontFamily: 'inherit', boxSizing: 'border-box',
            },
            input: { fontSize: 13, border: BORDER, borderRadius: 8, background: 'transparent', color: 'inherit', padding: '4px 8px', fontFamily: 'inherit' },
            error: { color: '#dc2626', fontSize: 12.5 },
            ok: { color: '#16a34a', fontSize: 12.5 },
            badge: (on) => ({
                display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 11.5,
                border: BORDER, color: on ? '#16a34a' : MUTED,
            }),
        };

        function api(path, options) {
            const opts = options || {};
            const world = opts.world;
            const query = path.includes('?') ? '&' : '?';
            const url = world ? `/dsh-zawaluduo${path}${query}world=${encodeURIComponent(world)}` : `/dsh-zawaluduo${path}`;
            const { world: _ignored, ...rest } = opts;
            return fetch(url, { headers: { accept: 'application/json' }, ...rest }).then((res) => {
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

        function Kv({ k, v, badge }) {
            return h('div', { style: styles.kv },
                h('span', { style: styles.meta }, k),
                h('span', null, badge ? h('span', { style: styles.badge(v === true) }, v ? '开' : '关') : String(v ?? '—')));
        }

        function Overview({ data }) {
            const state = data.state || {};
            const life = data.life || {};
            const alarm = life.alarm || {};
            const spend = life.spend || {};
            const archive = data.archive || {};
            const files = data.files || [];
            return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
                h('div', { style: styles.cards },
                    h('div', { style: styles.card },
                        h('div', { style: { ...styles.meta, marginBottom: 8 } }, '世界'),
                        h(Kv, { k: '世界 id', v: data.worldId }),
                        h(Kv, { k: '运行中', v: state.running === true, badge: true }),
                        h(Kv, { k: '记忆轮数', v: state.memoryTurns ?? '—' }),
                        h(Kv, { k: '工作区权限', v: state.workspacePermission ?? '—' })),
                    h('div', { style: styles.card },
                        h('div', { style: { ...styles.meta, marginBottom: 8 } }, '通道'),
                        h(Kv, { k: 'QQ', v: state.qqEnabled === true, badge: true }),
                        h(Kv, { k: '微信', v: state.wechatEnabled === true, badge: true }),
                        h(Kv, { k: '压缩已接管', v: state.compactionSwapped === true, badge: true })),
                    h('div', { style: styles.card },
                        h('div', { style: { ...styles.meta, marginBottom: 8 } }, '生活线'),
                        h(Kv, { k: '闹钟', v: fmt(alarm.at) }),
                        h(Kv, { k: '闹钟来源', v: alarm.source ?? '—' }),
                        h(Kv, { k: '花费', v: spend.yuan != null ? `¥${spend.yuan}` : '—' }),
                        h(Kv, { k: '记账日', v: spend.day ?? '—' })),
                    h('div', { style: styles.card },
                        h('div', { style: { ...styles.meta, marginBottom: 8 } }, '档案'),
                        h(Kv, { k: '说说', v: data.posts.length }),
                        h(Kv, { k: '日记', v: data.diary.length }),
                        h(Kv, { k: '图片', v: data.photos.length }),
                        h(Kv, { k: '房间文件', v: data.roomDocs.length }),
                        h(Kv, { k: '对话文件', v: archive.conversations ?? 0 }),
                        h(Kv, { k: '归档库', v: archive.archiveBytes ? `${(archive.archiveBytes / 1024).toFixed(0)} KB` : '—' }))),
                h('div', { style: styles.card },
                    h('div', { style: { ...styles.meta, marginBottom: 8 } }, `世界文件（${files.length}）`),
                    files.length
                        ? files.map((f) => h('div', { key: f.path, style: styles.kv },
                            h('span', null, f.path),
                            h('span', { style: styles.meta }, `${f.bytes} 字节`)))
                        : h('p', { style: styles.empty }, '世界里还没有人设或自述文件。')),
                h('div', { style: { ...styles.meta, fontFamily: 'monospace', fontSize: 11.5 } }, data.worldDir));
        }

        function Editor({ file, world, onSaved }) {
            const [state, setState] = React.useState({ loading: true, text: '', saved: '' });
            const [dirty, setDirty] = React.useState(false);
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');

            React.useEffect(() => {
                let alive = true;
                setState({ loading: true, text: '', saved: '' });
                setDirty(false);
                api('/file?path=' + encodeURIComponent(file.path), { world }).then(
                    (json) => { if (alive) setState({ loading: false, text: json.text }); },
                    (e) => { if (alive) { setState({ loading: false, text: '' }); setError(String(e.message || e)); } },
                );
                return () => { alive = false; };
            }, [file.path, world]);

            const save = async () => {
                setBusy(true); setError('');
                try {
                    await api('/file?path=' + encodeURIComponent(file.path), {
                        world, method: 'PUT',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ text: state.text }),
                    });
                    setDirty(false);
                    onSaved && onSaved();
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            if (state.loading) return h('p', { style: styles.empty }, '读取中…');
            return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                h('div', { style: styles.bar },
                    h('span', { style: styles.meta }, file.path),
                    h('span', { style: styles.meta }, `${state.text.length} 字符`),
                    h('button', { style: styles.primary, onClick: save, disabled: busy || !dirty, title: '保存前会留一份 .bak' }, busy ? '保存中…' : '保存'),
                    dirty ? h('span', { style: styles.meta }, '有未保存的修改') : null),
                h('textarea', {
                    style: { ...styles.textarea, minHeight: 420, lineHeight: 1.7 },
                    value: state.text,
                    onChange: (e) => { setState({ ...state, text: e.target.value }); setDirty(true); },
                    spellCheck: false,
                }),
                error ? h('p', { style: styles.error }, error) : null);
        }

        function DiaryPanel({ data, onOpen }) {
            if (!data.diary.length) return h('p', { style: styles.empty }, '还没有日记。');
            return h('div', null, data.diary.map((day) => h('div', { key: day.date, style: { ...styles.post, cursor: 'pointer' }, onClick: () => onOpen(day.date) },
                h('div', { style: styles.row },
                    h('strong', { style: { fontSize: 14 } }, day.date),
                    h('span', { style: styles.meta }, `${day.bytes || 0} 字节`)),
                h('div', { style: { ...styles.meta, marginTop: 6 } }, day.title),
                day.excerpt ? h('p', { style: { ...styles.pre, marginTop: 8, color: MUTED } }, day.excerpt + '…') : null)));
        }

        function AlbumPanel({ data }) {
            if (!data.photos.length) return h('p', { style: styles.empty }, '房间里还没有图片。');
            return h('div', null,
                h('p', { style: { ...styles.meta, marginBottom: 10 } }, `共 ${data.photos.length} 张`),
                h('div', { style: styles.grid }, data.photos.map((photo) => h('a', {
                    key: photo.rel, href: `/dsh-zawaluduo/photo/${encodeURIComponent(photo.rel)}`, target: '_blank', rel: 'noreferrer', title: photo.name,
                }, h('img', { src: `/dsh-zawaluduo/photo/${encodeURIComponent(photo.rel)}`, alt: photo.name, style: styles.thumb, loading: 'lazy' })))));
        }

        function RoomPanel({ data, onEdit }) {
            const docs = data.files.filter((f) => f.room);
            if (!docs.length) return h('p', { style: styles.empty }, '房间里还没有 md 文件。');
            return h('div', null, docs.map((doc) => h('div', { key: doc.path, style: styles.post },
                h('div', { style: styles.row },
                    h('strong', { style: { fontSize: 14 } }, doc.name),
                    h('span', { style: styles.meta }, `${doc.bytes || 0} 字节`)),
                h('div', { style: { ...styles.bar, marginTop: 8 } },
                    h('button', { style: styles.button, onClick: () => onEdit(doc) }, '打开')))));
        }

        function Timeline({ data, world, reload }) {
            const [draft, setDraft] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');

            const submit = async () => {
                const text = draft.trim();
                if (!text || busy) return;
                setBusy(true); setError('');
                try {
                    const json = await api('/posts', { world, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ text }) });
                    setDraft('');
                    reload(json.posts);
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setBusy(false);
                }
            };

            const remove = async (index) => {
                if (!window.confirm('删掉这条说说？')) return;
                try {
                    const json = await api('/posts/' + index, { world, method: 'DELETE' });
                    reload(json.posts);
                } catch (e) {
                    setError(String(e.message || e));
                }
            };

            return h('div', null,
                h('div', { style: { ...styles.card, marginBottom: 14 } },
                    h('textarea', {
                        style: styles.textarea,
                        placeholder: '写一条说说——她会自己写；这里也可以替她记一句。',
                        value: draft,
                        onChange: (e) => setDraft(e.target.value),
                        maxLength: 4000,
                    }),
                    h('div', { style: { ...styles.bar, marginTop: 8, justifyContent: 'space-between' } },
                        h('span', { style: styles.meta }, `${draft.length} / 4000`),
                        h('button', { style: styles.primary, onClick: submit, disabled: busy || !draft.trim() }, busy ? '发布中…' : '发布'))),
                error ? h('p', { style: styles.error }, error) : null,
                data.posts.length === 0
                    ? h('p', { style: styles.empty }, '还没有说说。写一条，或者等她写进 space/posts.jsonl。')
                    : data.posts.map((post) => h('div', { key: post.index, style: styles.post },
                        h('p', { style: { ...styles.pre, marginBottom: 8 } }, post.text),
                        h('div', { style: { ...styles.row, ...styles.meta } },
                            h('span', { style: styles.meta }, fmt(post.at) + (post.source ? ` · ${post.source}` : '')),
                            h('button', { style: styles.danger, onClick: () => remove(post.index) }, '删除')))));
        }

        function Page() {
            const [world, setWorld] = React.useState('');
            const [tab, setTab] = React.useState('overview');
            const [data, setData] = React.useState(null);
            const [error, setError] = React.useState('');
            const [loading, setLoading] = React.useState(true);
            const [openDate, setOpenDate] = React.useState('');
            const [editing, setEditing] = React.useState(null);

            const load = React.useCallback(async (worldId) => {
                setLoading(true); setError('');
                try {
                    const json = await api('/overview', worldId ? { world: worldId } : {});
                    setData(json);
                    setWorld(json.worldId);
                } catch (e) {
                    setError(String(e.message || e));
                } finally {
                    setLoading(false);
                }
            }, []);

            React.useEffect(() => { load(''); }, [load]);

            if (loading) return h('p', { style: styles.empty }, '读取中…');
            if (error) return h('p', { style: styles.error }, '读不到她的世界：' + error);
            if (!data) return h('p', { style: styles.empty }, '没有数据。');

            const tabs = [
                ['overview', '概览'],
                ['persona', '人设'],
                ['prompt', '世界提示词'],
                ['diary', '记录'],
                ['album', '相册'],
                ['room', '房间'],
                ['timeline', '说说'],
            ];

            const go = (id) => { setTab(id); setOpenDate(''); setEditing(null); };
            const persona = { name: 'persona.md', path: 'persona.md', bytes: 0 };
            const prompt = { name: 'world-prompt.md', path: 'world-prompt.md', bytes: 0 };

            return h('div', { style: styles.wrap },
                h('div', { style: styles.header },
                    data.worlds.length > 1
                        ? h('label', { style: { ...styles.meta, display: 'flex', gap: 6, alignItems: 'center' } },
                            '世界',
                            h('select', {
                                style: styles.input, value: world,
                                onChange: (e) => { setWorld(e.target.value); setOpenDate(''); setEditing(null); load(e.target.value); },
                            }, data.worlds.map((id) => h('option', { key: id, value: id }, id))))
                        : h('span', { style: styles.meta }, `世界 ${world}`),
                    h('span', { style: styles.meta }, (data.state && data.state.running ? '运行中' : '已停止') + ` · 说说 ${data.posts.length} · 日记 ${data.diary.length} · 图片 ${data.photos.length}`),
                    h('button', { style: { ...styles.button, marginLeft: 'auto' }, onClick: () => load(world) }, '刷新')),
                h('div', { style: styles.bar }, tabs.map(([id, label]) => h('button', { key: id, style: styles.tab(tab === id && !editing && !openDate), onClick: () => go(id) }, label))),
                editing
                    ? h('div', null,
                        h('div', { style: styles.bar },
                            h('button', { style: styles.button, onClick: () => setEditing(null) }, '← 返回'),
                            h('span', { style: styles.meta }, editing.name)),
                        h('div', { style: { marginTop: 12 } },
                            h(Editor, { file: editing, world, onSaved: () => {} })))
                    : tab === 'overview'
                        ? h(Overview, { data })
                        : tab === 'persona'
                            ? h(Editor, { file: persona, world, onSaved: () => {} })
                            : tab === 'prompt'
                                ? h(Editor, { file: prompt, world, onSaved: () => {} })
                                : tab === 'diary'
                                    ? (openDate
                                        ? h('div', null,
                                            h('div', { style: styles.bar }, h('button', { style: styles.button, onClick: () => setOpenDate('') }, '← 返回'), h('span', { style: styles.meta }, openDate)),
                                            h(DiaryDetail, { date: openDate, world }))
                                        : h(DiaryPanel, { data, onOpen: setOpenDate }))
                                    : tab === 'album'
                                        ? h(AlbumPanel, { data })
                                        : tab === 'room'
                                            ? h(RoomPanel, { data, onEdit: setEditing })
                                            : h(Timeline, { data, world, reload: (posts) => setData({ ...data, posts }) }));
        }

        function DiaryDetail({ date, world }) {
            const [state, setState] = React.useState({ loading: true });
            React.useEffect(() => {
                let alive = true;
                api('/diary/' + encodeURIComponent(date), { world }).then(
                    (json) => { if (alive) setState({ loading: false, text: json.markdown }); },
                    (e) => { if (alive) setState({ loading: false, error: String(e.message || e) }); },
                );
                return () => { alive = false; };
            }, [date, world]);
            if (state.loading) return h('p', { style: styles.empty }, '读取中…');
            if (state.error) return h('p', { style: styles.error }, '读取失败：' + state.error);
            return h('div', { style: { ...styles.card, marginTop: 12 } }, h('pre', { style: styles.pre }, state.text));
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
