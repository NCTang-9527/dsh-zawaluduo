/**
 * T64/T65 文档契约（node:test，零依赖）：历史文档必须一眼看出是历史，且不再被当现状。
 * 只读 docs/，不联网、不依赖 DSH。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DOCS = join(import.meta.dirname, '..', 'docs');
const read = (name) => readFileSync(join(DOCS, name), 'utf8');

test('T64：01/02/03 三份历史文档首屏都有归档状态 + 当前替代/当前实现入口', () => {
    for (const name of ['01-总体设计.md', '02-内网穿透与公网访问.md', '03-服务器与成本.md']) {
        const head = read(name).slice(0, 1600);
        assert.match(head, /归档状态/, `${name} 首屏缺归档状态`);
        assert.match(head, /T64 已重核/, `${name} 缺 T64 重核标记`);
        assert.match(head, /当前替代文档|当前实现状态/, `${name} 缺当前替代/当前实现入口`);
    }
});

test('T64：01 的 feature-server、数据模型、API 三节各有「未实现」节级标注', () => {
    const text = read('01-总体设计.md');
    for (const heading of ['### 4.2 feature-server（窗户）', '## 5. 数据模型', '## 6. API 设计']) {
        const start = text.indexOf(heading);
        assert.ok(start >= 0, `缺标题 ${heading}`);
        const after = text.slice(start + heading.length, start + heading.length + 700);
        assert.match(after, /T64 标注：未实现（归档设计）/, `${heading} 后缺节级未实现标注`);
    }
    assert.match(text, /SQLite 表与 DDL 均没有落地/);
    assert.match(text, /当前接口见 \[07 控制台参考\]/);
});

test('T64：02 的 /opt/worldhost 已标过期且指向当前文档；03 给出价格区间与检索日期', () => {
    const penetration = read('02-内网穿透与公网访问.md');
    assert.match(penetration, /`\/opt\/worldhost\/\.\.\.` 是早期载体机布局，已过期/);
    assert.match(penetration, /不能照抄路径或当成当前部署位置/);
    assert.match(penetration, /\[09 独立只读窗户\]\(09-服务器版参考\.md\)/);

    const cost = read('03-服务器与成本.md');
    assert.match(cost, /T64 价格区间（检索于 2026-11，仅历史估算）/);
    assert.match(cost, /¥99–200\/年/);
    assert.match(cost, /\$1\.92–6\/月/);
    assert.match(cost, /禁止把本页数字当报价或采购依据/);
});

test('T65：00 有历史形态登记，四种形态都有状态与证据', () => {
    const overview = read('00-总览.md');
    assert.match(overview, /T65 归档口径/);
    assert.match(overview, /附录 A · 历史形态登记（T65，2026-12-15）/);
    for (const form of ['feature-server（登录 / 留言板 / 数据库 / 缩略图 / outbox）', 'Matrix / 官方 QQ Bot', '外网窗户鉴权', '`worldhost.toml`']) {
        assert.ok(overview.includes(form), `缺历史形态 ${form}`);
    }
    assert.match(overview, /\| feature-server[^\n]*\| \*\*未实现\*\*；早期方向已变 \|/);
    assert.match(overview, /\| Matrix \/ 官方 QQ Bot[^\n]*\| \*\*已废弃（第一版设想）\*\*/);
    assert.match(overview, /\| 外网窗户鉴权[^\n]*Basic\+scrypt/);
    assert.match(overview, /\| `worldhost\.toml`[^\n]*\| \*\*不读\*\*（历史配置）/);
    assert.ok(overview.includes('examples/README.md'));
});

test('T65：docs 索引把 00 标为早期总览，并指向 T64/T65 标注', () => {
    const index = read('README.md');
    assert.match(index, /\| \[00 总览\]\(00-总览\.md\) \| 早期总览（正文已过时，T65 已加归档口径）/);
    assert.match(index, /T64 已重核/);
    assert.match(index, /附录 A 是 T65 历史形态登记/);
});
