/**
 * 她的空间 · Client 半边
 *
 * 在 DSH 设置里加一个「她的空间」页：时间线 / 日记 / 相册。
 * 只读，数据来自 Host 半边的 /dsh-zawaluduo/*。
 */
window.__ModuleLoader__.load({
    id: 'dsh-zawaluduo',
    factory(require) {
        const React = require('react');
        const h = React.createElement;

        const BORDER = '1px solid var(--dsw-alias-border, rgba(127,127,127,0.28))';
        const MUTED = 'var(--dsw-alias-text-secondary, rgba(127,127,127,0.9))';
        const CARD = 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.06))';

        const styles = {
            wrap: { display: 'flex', flexDirection: 'column', gap: 14, padding: '4px 0 24px' },
            bar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
            tab: (active) => ({
                padding: '6px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
                border: active ? '1px solid var(--dsw-alias-accent, #3b82f6)' : BORDER,
                background: active ? 'var(--dsw-alias-bg-selected, rgba(59,130,246,0.12))' : 'transparent',
                color: 'inherit', fontWeight: active ? 600 : 400,
            }),
            meta: { color: MUTED, fontSize: 12 },
            card: { border: BORDER, borderRadius: 10, background: CARD, padding: '12px 14px' },
            post: { border: BORDER, borderRadius: 10, padding: '12px 14px', marginBottom: 10 },
            row: { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' },
            grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 },
            thumb: { width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: 8, border: BORDER, background: 'transparent' },
            pre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.7, fontSize: 13, margin: 0, fontFamily: 'inherit' },
            empty: { color: MUTED, fontSize: 13, padding: '12px 0' },
            button: { border: BORDER, background: 'transparent', color: 'inherit', borderRadius: 8, padding: '4px 10px', cursor: 'pointer', fontSize: 12 },
        };

        function useJson(url) {
            const [state, setState] = React.useState({ loading: Boolean(url), value: undefined, error: undefined });
            React.useEffect(() => {
                if (!url) {
                    setState({ loading: false, value: undefined, error: undefined });
                    return undefined;
                }
                let alive = true;
                setState({ loading: true, value: undefined, error: undefined });
                fetch(url, { headers: { accept: 'application/json' } })
                    .then((res) => (res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status))))
                    .then((value) => { if (alive) setState({ loading: false, value, error: undefined }); })
                    .catch((error) => { if (alive) setState({ loading: false, value: undefined, error: String(error && error.message || error) }); });
                return () => { alive = false; };
            }, [url]);
            return state;
        }

        function when(iso) {
            if (!iso) return '';
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return String(iso);
            const p = (n) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
        }

        function Timeline({ posts }) {
            if (!posts.length) return h('p', { style: styles.empty }, '还没有说说。她写进 space/posts.jsonl 就会出现在这里。');
            return h('div', null, posts.map((post, i) => h('div', { key: i, style: styles.post },
                h('p', { style: { ...styles.pre, marginBottom: 8 } }, post.text),
                h('div', { style: styles.meta }, when(post.at)))));
        }

        function DiaryList({ days, onOpen }) {
            if (!days.length) return h('p', { style: styles.empty }, '还没有日记。');
            return h('div', null, days.map((day) => h('div', { key: day.date, style: { ...styles.post, cursor: 'pointer' }, onClick: () => onOpen(day.date) },
                h('div', { style: styles.row },
                    h('strong', { style: { fontSize: 14 } }, day.date),
                    h('span', { style: styles.meta }, `${day.bytes || 0} 字节`)),
                h('div', { style: { ...styles.meta, marginTop: 6 } }, day.title),
                day.excerpt ? h('p', { style: { ...styles.pre, marginTop: 8, color: MUTED } }, day.excerpt + '…') : null)));
        }

        function DiaryDetail({ date, onBack }) {
            const state = useJson('/dsh-zawaluduo/diary/' + encodeURIComponent(date));
            return h('div', null,
                h('div', { style: styles.bar }, h('button', { style: styles.button, onClick: onBack }, '← 返回日记列表'), h('span', { style: styles.meta }, date)),
                state.loading ? h('p', { style: styles.empty }, '读取中…')
                    : state.error ? h('p', { style: styles.empty }, '读取失败：' + state.error)
                        : h('div', { style: { ...styles.card, marginTop: 12 } }, h('pre', { style: styles.pre }, state.value.markdown)));
        }

        function Album({ photos }) {
            if (!photos.length) return h('p', { style: styles.empty }, '房间里还没有图片。');
            return h('div', null,
                h('p', { style: { ...styles.meta, marginBottom: 10 } }, `共 ${photos.length} 张`),
                h('div', { style: styles.grid }, photos.map((photo) => h('a', {
                    key: photo.rel || photo.name, href: photo.url, target: '_blank', rel: 'noreferrer', title: photo.name,
                }, h('img', { src: photo.url, alt: photo.name, style: styles.thumb, loading: 'lazy' })))));
        }

        function Page() {
            const [tab, setTab] = React.useState('timeline');
            const [openDate, setOpenDate] = React.useState('');
            const overview = useJson('/dsh-zawaluduo/overview');

            if (overview.loading) return h('p', { style: styles.empty }, '读取中…');
            if (overview.error) return h('p', { style: styles.empty }, '读不到她的空间：' + overview.error + '（Host 半边可能没加载）');
            const data = overview.value || {};
            const tabs = [['timeline', '时间线'], ['diary', '日记'], ['album', '相册']];

            return h('div', { style: styles.wrap },
                h('div', { style: styles.bar },
                    tabs.map(([id, label]) => h('button', { key: id, style: styles.tab(tab === id), onClick: () => { setTab(id); setOpenDate(''); } }, label)),
                    h('span', { style: { ...styles.meta, marginLeft: 'auto' } }, `世界 ${data.worldId || '-'} · 说说 ${(data.posts || []).length} · 日记 ${(data.diary || []).length} · 图片 ${(data.photos || []).length}`)),
                tab === 'timeline' ? h(Timeline, { posts: data.posts || [] }) : null,
                tab === 'diary' ? (openDate ? h(DiaryDetail, { date: openDate, onBack: () => setOpenDate('') }) : h(DiaryList, { days: data.diary || [], onOpen: setOpenDate })) : null,
                tab === 'album' ? h(Album, { photos: data.photos || [] }) : null);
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
