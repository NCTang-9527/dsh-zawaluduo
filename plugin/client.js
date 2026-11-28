/**
 * THE WORLD · Client 半边
 *
 * 设置里的控制台：世界选择 + 状态栏 + 四个面板（时间线 / 日记 / 相册 / 房间）。
 * 时间线可发、可删；其余只读。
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
                padding: '6px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
                border: active ? `1px solid ${ACCENT}` : BORDER,
                background: active ? 'var(--dsw-alias-bg-selected, rgba(59,130,246,0.12))' : 'transparent',
                color: 'inherit', fontWeight: active ? 600 : 400,
            }),
            meta: { color: MUTED, fontSize: 12.5 },
            card: { border: BORDER, borderRadius: 10, background: CARD, padding: '12px 14px' },
            post: { border: BORDER, borderRadius: 10, padding: '12px 14px', marginBottom: 10, position: 'relative' },
            row: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' },
            grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 8 },
            thumb: { width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: 8, border: BORDER, background: 'transparent', display: 'block' },
            pre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.7, fontSize: 13, margin: 0, fontFamily: 'inherit' },
            empty: { color: MUTED, fontSize: 13, padding: '12px 0' },
            button: { border: BORDER, background: 'transparent', color: 'inherit', borderRadius: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12.5 },
            primary: { border: `1px solid ${ACCENT}`, background: ACCENT, color: '#fff', borderRadius: 8, padding: '5px 14px', cursor: 'pointer', fontSize: 12.5, fontWeight: 600 },
            danger: { border: BORDER, background: 'transparent', color: MUTED, borderRadius: 8, padding: '2px 8px', cursor: 'pointer', fontSize: 12 },
            textarea: {
                width: '100%', minHeight: 64, resize: 'vertical', fontSize: 13, lineHeight: 1.6,
                border: BORDER, borderRadius: 8, background: 'transparent', color: 'inherit',
                padding: '8px 10px', fontFamily: 'inherit', boxSizing: 'border-box',
            },
            input: {
                fontSize: 13, border: BORDER, borderRadius: 8, background: 'transparent',
                color: 'inherit', padding: '4px 8px', fontFamily: 'inherit',
            },
            error: { color: '#dc2626', fontSize: 12.5 },
            link: { color: 'inherit', textDecoration: 'none' },
        };

        function api(path, options) {
            const query = path.includes('?') ? '&' : '?';
            const world = options && options.world;
            const url = world ? `/dsh-zawaluduo${path}${query}world=${encodeURIComponent(world)}` : `/dsh-zawaluduo${path}`;
            return fetch(url, { headers: { accept: 'application/json' }, ...(options || {}) }).then((res) => {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            });
        }

        function fmt(iso) {
            if (!iso) return '';
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return String(iso);
            const p = (n) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
        }

        function Detail({ kind, name, world, onBack }) {
            const [state, setState] = React.useState({ loading: true });
            React.useEffect(() => {
                let alive = true;
                setState({ loading: true });
                const path = kind === 'diary' ? `/diary/${encodeURIComponent(name)}` : `/room/${encodeURIComponent(name)}`;
                api(path, { world }).then(
                    (json) => { if (alive) setState({ loading: false, text: json.markdown }); },
                    (error) => { if (alive) setState({ loading: false, error: String(error.message || error) }); },
                );
                return () => { alive = false; };
            }, [kind, name, world]);

            return h('div', null,
                h('div', { style: styles.bar, className: '' },
                    h('button', { style: styles.button, onClick: onBack }, '← 返回'),
                    h('span', { style: styles.meta }, name)),
                state.loading
                    ? h('p', { style: styles.empty }, '读取中…')
                    : state.error
                        ? h('p', { style: styles.error }, '读取失败：' + state.error)
                        : h('div', { style: { ...styles.card, marginTop: 12 } }, h('pre', { style: styles.pre }, state.text)));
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
                            h('button', { style: styles.danger, onClick: () => remove(post.index), title: '删除' }, '删除')))));
        }

        function DiaryPanel({ data, world, onOpen }) {
            if (!data.diary.length) return h('p', { style: styles.empty }, '还没有日记。');
            return h('div', null, data.diary.map((day) => h('div', {
                key: day.date, style: { ...styles.post, cursor: 'pointer' }, onClick: () => onOpen(day.date),
            },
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

        function RoomPanel({ data, world, onOpen }) {
            if (!data.roomDocs.length) return h('p', { style: styles.empty }, '房间里还没有 md 文件。');
            return h('div', null, data.roomDocs.map((doc) => h('div', {
                key: doc.name, style: { ...styles.post, cursor: 'pointer' }, onClick: () => onOpen(doc.name),
            },
                h('div', { style: styles.row },
                    h('strong', { style: { fontSize: 14 } }, doc.name),
                    h('span', { style: styles.meta }, `${doc.size || 0} 字节`)))));
        }

        function Page() {
            const [world, setWorld] = React.useState('');
            const [tab, setTab] = React.useState('timeline');
            const [data, setData] = React.useState(null);
            const [error, setError] = React.useState('');
            const [loading, setLoading] = React.useState(true);
            const [openDate, setOpenDate] = React.useState('');
            const [openRoom, setOpenRoom] = React.useState('');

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
            if (error) return h('p', { style: styles.error }, '读不到她的空间：' + error + '（Host 半边可能没加载）');
            if (!data) return h('p', { style: styles.empty }, '没有数据。');

            const tabs = [['timeline', '时间线'], ['diary', '日记'], ['album', '相册'], ['room', '房间']];
            const detail = openDate ? h(Detail, { kind: 'diary', name: openDate, world, onBack: () => setOpenDate('') })
                : openRoom ? h(Detail, { kind: 'room', name: openRoom, world, onBack: () => setOpenRoom('') })
                    : null;

            return h('div', { style: styles.wrap },
                h('div', { style: styles.header },
                    data.worlds.length > 1
                        ? h('label', { style: { ...styles.meta, display: 'flex', gap: 6, alignItems: 'center' } },
                            '世界',
                            h('select', {
                                style: styles.input, value: world,
                                onChange: (e) => { setWorld(e.target.value); setOpenDate(''); setOpenRoom(''); load(e.target.value); },
                            }, data.worlds.map((id) => h('option', { key: id, value: id }, id))))
                        : h('span', { style: styles.meta }, `世界 ${world}`),
                    h('span', { style: styles.meta }, `说说 ${data.posts.length} · 日记 ${data.diary.length} · 图片 ${data.photos.length} · 文件 ${data.roomDocs.length}`),
                    h('button', { style: { ...styles.button, marginLeft: 'auto' }, onClick: () => load(world) }, '刷新')),
                h('div', { style: styles.bar },
                    tabs.map(([id, label]) => h('button', {
                        key: id, style: styles.tab(tab === id && !detail),
                        onClick: () => { setTab(id); setOpenDate(''); setOpenRoom(''); },
                    }, label))),
                h('div', { style: { ...styles.meta, fontFamily: 'monospace', fontSize: 11.5 } }, data.worldDir),
                detail
                    ? detail
                    : tab === 'timeline'
                        ? h(Timeline, { data, world, reload: (posts) => setData({ ...data, posts }) })
                        : tab === 'diary'
                            ? h(DiaryPanel, { data, world, onOpen: setOpenDate })
                            : tab === 'album'
                                ? h(AlbumPanel, { data })
                                : h(RoomPanel, { data, world, onOpen: setOpenRoom }));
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
