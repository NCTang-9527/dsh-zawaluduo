/**
 * 检查点：把一天发生过的事**用代码**摘要出来。
 *
 * 为什么要有这个东西：日结钟现在开的是总结回合（`summary`），她写完日记就算完。
 * 但「她今天写没写、写了什么」是不可控的——模型可能写得很好，也可能只写一句话。
 * 而「今天到底发生了什么」是可以从 `events.jsonl` / `ledger.jsonl` / `turns/` 里
 * **确定性地**算出来的。两者分开记：
 *
 *   - **她的日记**：模型写，进 `homes/<id>/diary/<day>.md`，是主观的；
 *   - **世界事实摘要**：代码写，进检查点，是客观的。
 *
 * 这样检查点就不依赖「她今天心情如何、有没有听话」，而重启后、跨天时、
 * 隔一周回看时都能对上账。
 *
 * 三触发（T2.3）：
 *   1. **日结**：summary 回合跑完 → 写当天检查点；
 *   2. **重启中断**：启动时发现「昨天有回合没关」或「昨天没写检查点」→ 补一次；
 *   3. **上下文超阈值**：摘要出来给 `world_overview` 用（本文件只负责算事实，
 *      阈值判断在调用方，但 `shouldCheckpointOnPressure()` 提供了纯函数）。
 *
 * 零依赖、不碰 DSH、不碰模型。凡是「读事实 → 算摘要」的都在这里。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// 「城主来找过她」不算世界事件（它是她自己的回合，不开回合、不改世界），
// 但它确实是这一天发生过的事——所以由检查点单独统计，见 `saidBy`。
import { countSaysByDay } from './says.mjs';
// T11.5：世界内路径（checkpoints/、turns/、events.jsonl、diary）统一从 layout 取
import { worldPathsFromDir } from './layout.mjs';

function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

function readText(file) {
    try {
        return stripBom(readFileSync(file, 'utf8'));
    }
    catch {
        return undefined;
    }
}

function readJsonl(file) {
    const text = readText(file);
    if (text === undefined)
        return [];
    const out = [];
    for (const line of text.split('\n')) {
        const raw = line.trim();
        if (!raw)
            continue;
        try {
            out.push(JSON.parse(raw));
        }
        catch { /* 坏行跳过 */ }
    }
    return out;
}

function readJson(file) {
    const text = readText(file);
    if (text === undefined)
        return undefined;
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}

function writeTextAtomic(file, text) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, file);
}

/** 检查点目录：按世界分，按天一个文件。 */
export function checkpointDir(worldDir) {
    const p = worldPathsFromDir(worldDir);
    // lint-layout-ignore: `p` 为空说明 worldDir 不是布局形状（单测），layout 无从推导
    return p ? p.checkpointsDir() : join(worldDir, 'checkpoints');
}

export function checkpointFile(worldDir, day) {
    const p = worldPathsFromDir(worldDir);
    return p ? p.checkpointFile(day) : join(checkpointDir(worldDir), `${day}.json`);
}

/** 某个事件的本地日期（用记录自带的 at，转成本地日历日）。 */
export function dayOf(record, timeZone) {
    const at = Date.parse(record && record.at ? record.at : '');
    if (!Number.isFinite(at))
        return undefined;
    try {
        return new Intl.DateTimeFormat('sv-SE', timeZone ? { timeZone } : undefined).format(new Date(at));
    }
    catch {
        return new Date(at).toISOString().slice(0, 10);
    }
}

/** 取某一天的事件（按 `at` 的本地日过滤，不信任文件名）。 */
export function eventsOfDay(worldDir, day, timeZone) {
    return readJsonl(worldEventsFile(worldDir)).filter((record) => dayOf(record, timeZone) === day);
}

/** 取某一天的账。 */
export function ledgerOfDay(worldDir, day, timeZone) {
    return readJsonl(worldLedgerFile(worldDir)).filter((record) => dayOf(record, timeZone) === day);
}

/** `events.jsonl` / `ledger.jsonl`：世界级文件，形状归 layout 管。 */
function worldEventsFile(worldDir) {
    const p = worldPathsFromDir(worldDir);
    return p ? p.file('events.jsonl') : join(worldDir, 'events.jsonl');
}

function worldLedgerFile(worldDir) {
    const p = worldPathsFromDir(worldDir);
    return p ? p.file('ledger.jsonl') : join(worldDir, 'ledger.jsonl');
}

/**
 * 某一天各居民的回合收尾情况。
 *
 * 每个居民一个 `turns/<id>.json`，只留**当天开的那一个**：
 * 跨天残留的旧回合不算今天的账（它属于那天）。
 */
export function turnsOfDay(worldDir, day) {
    const p = worldPathsFromDir(worldDir);
    // lint-layout-ignore: worldDir 不是 layout 形状（单测）时的直连拼法
    const dir = p ? p.turnsDir() : join(worldDir, 'turns');
    const out = [];
    let names = [];
    try {
        names = readdirSync(dir).filter((name) => name.endsWith('.json'));
    }
    catch {
        return out;
    }
    for (const name of names) {
        const turn = readJson(join(dir, name));
        if (!turn || turn.day !== day)
            continue;
        out.push(turn);
    }
    return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

/**
 * 算出一天的事实摘要。
 *
 * 只数**代码能证明**的事：谁动了、动了什么、花了多少钱、有没有饿着、哪几个回合没收尾。
 * 不写任何解释性文字——解释是模型的事，事实是代码的事，混在一起就两边都不可信。
 *
 * @param {object} input
 * @param {string} input.worldDir
 * @param {string} input.day
 * @param {string[]} [input.agents]   这一天的居民 id
 * @param {string} [input.timeZone]
 */
export function buildFacts({ worldDir, day, agents, timeZone }) {
    const events = eventsOfDay(worldDir, day, timeZone);
    const ledger = ledgerOfDay(worldDir, day, timeZone);
    const turns = turnsOfDay(worldDir, day);

    // 谁行动了：turn/open 出现过的居民
    const acted = new Set();
    // 谁到了哪：arrive 记录
    const moves = [];
    // 谁跟谁说了话、寄了信
    const talks = [];
    const letters = [];
    // 谁饿了
    const hungry = new Set();
    // T4.4：谁失信了（答应了到期没做）
    const brokenPromises = [];
    // T4.5c：偶遇（别人到场时她在）。只给见证人看，是对她说的「你在码头时，X 来过」。
    const encounters = [];
    // 哪些回合超时 / 僵尸收尾
    const badCloses = [];
    for (const event of events) {
        const kind = event.kind;
        if (kind === 'turn/open' && event.agent)
            acted.add(event.agent);
        else if (kind === 'arrive')
            moves.push({ agent: event.agent, place: event.place });
        else if (kind === 'talk')
            talks.push({ from: event.from, to: event.to, agent: event.agent });
        else if (kind === 'letter')
            letters.push({ from: event.from, to: event.to });
        else if (kind === 'hungry')
            hungry.add(event.agent);
        else if (kind === 'broken-promise')
            brokenPromises.push({ agent: event.agent, to: event.to, what: event.what, due: event.due });
        else if (kind === 'encounter' && event.a && event.b)
            encounters.push({ a: event.a, b: event.b, place: event.place });
        else if (kind === 'turn/close' && event.reason && event.reason !== 'model' && event.reason !== 'done' && event.reason !== 'wait')
            badCloses.push({ agent: event.agent, reason: event.reason });
    }
    /**
     * 行动过的人：以**回合文件**为准，事件只作补充。
     *
     * 为什么不能只看 `turn/open` 事件：调度器是**先写好 `turns/<id>.json` 再叫醒**的
     * （这样中途被杀也能看出「这一拍开过」），引擎的 `openTurn()` 读到已存在的回合
     * 就直接返回——**不会**再记一条 `turn/open`。所以生产环境里那条事件几乎从不出现，
     * 只数它的话，事实摘要会永远报「没有人行动」。
     *
     * 2026-12-06 端到端实测发现：一天跑了五拍、走动三条、有房租，摘要却说「行动：没有人」。
     *
     * 口径：当天有回合文件、且不是 `user`（纯聊天不算「过日子」）的居民，
     * 就算行动过。`turn/open` 事件仍然收——它覆盖「回合文件已被删/被覆盖」的边角情况。
     */
    for (const turn of turns) {
        if (turn && turn.id && turn.kind !== 'user')
            acted.add(turn.id);
    }
    // 收尾过的居民也算：万一回合文件被新的一拍覆盖了，close 事件还在
    for (const event of events) {
        if (event.kind === 'turn/close' && event.agent)
            acted.add(event.agent);
    }

    // 钱：按 kind 分桶，别把零花和消费混成一个数
    const money = {};
    let spent = 0;
    let earned = 0;
    for (const entry of ledger) {
        if (!entry || typeof entry.kind !== 'string')
            continue;
        const amount = Number(entry.amount ?? entry.cost);
        const bucket = money[entry.kind] ?? { count: 0, yuan: 0 };
        bucket.count += 1;
        if (Number.isFinite(amount))
            bucket.yuan += amount;
        money[entry.kind] = bucket;
        if (entry.kind === 'buy' && Number.isFinite(amount))
            spent += amount;
        if ((entry.kind === 'allowance' || entry.kind === 'earning') && Number.isFinite(amount))
            earned += amount;
    }

    // 回合：开着的（没有 closedAt）说明这天没收尾，重启补检查点时最有价值的信息
    const openTurns = turns.filter((turn) => !turn.closedAt).map((turn) => turn.id);
    const closed = turns.filter((turn) => Boolean(turn.closedAt));

    return {
        day,
        worldDir,
        agents: Array.isArray(agents) ? agents.slice().sort() : [],
        events: events.length,
        acted: [...acted].sort(),
        moves,
        talks,
        letters,
        hungry: [...hungry].sort(),
        // T3.4：主人来找她说话（用户回合）——名册、事件、回合文件里都没有它，
        // 只有 says/ 下那份记录。日记要「城主交互与自主醒来同记」，事实侧就从这里来。
        saidBy: countSaysByDay(worldDir, day),
        // T4.4：失信（答应了、到期没做）。它是一天里的事实，写进检查点而不是每轮提示词。
        brokenPromises,
        // T4.5c：偶遇。`b` 是见证人，渲染时只对他出现。
        encounters,
        money,
        spent: Math.round(spent * 100) / 100,
        earned: Math.round(earned * 100) / 100,
        turns: {
            total: turns.length,
            closed: closed.length,
            open: openTurns,
            badCloses,
        },
        factsConfidence: events.length ? 'from-events' : 'empty',
    };
}

/**
 * 把事实渲染成给人/给模型读的短段落。
 *
 * 刻意很短：检查点会被塞进后续的上下文，长了自己就变成噪声。
 */
export function renderFacts(facts) {
    if (!facts || typeof facts !== 'object')
        return '';
    // 字段可能不全：检查点会从磁盘读回来重新渲染，旧版本写的没有新字段也就没有不会崩，
    // 但调用方也可能只传 partial facts（测试、或只补某个维度）。
    const acted = Array.isArray(facts.acted) ? facts.acted : [];
    const moves = Array.isArray(facts.moves) ? facts.moves : [];
    const talks = Array.isArray(facts.talks) ? facts.talks : [];
    const letters = Array.isArray(facts.letters) ? facts.letters : [];
    const hungry = Array.isArray(facts.hungry) ? facts.hungry : [];
    const turns = facts.turns && typeof facts.turns === 'object' ? facts.turns : {};
    const openTurns = Array.isArray(turns.open) ? turns.open : [];
    const badCloses = Array.isArray(turns.badCloses) ? turns.badCloses : [];
    const spent = Number(facts.spent) || 0;
    const earned = Number(facts.earned) || 0;
    const saidBy = facts.saidBy && typeof facts.saidBy === 'object' ? facts.saidBy : {};
    const saidTotal = Object.values(saidBy).reduce((sum, n) => sum + (Number(n) || 0), 0);

    const lines = [];
    // 真的什么都没发生就直说，不要列一堆「没有人 / 0 次」——
    // 检查点会被塞进后续上下文，全是空项等于白占位置。
    const nothing = !acted.length && !moves.length && !talks.length && !letters.length
        && !hungry.length && !openTurns.length && !badCloses.length && !spent && !earned && !saidTotal
        && !(Array.isArray(facts.brokenPromises) && facts.brokenPromises.length);
    if (nothing)
        return '- 今天没有记录。';
    lines.push(`- 行动：${acted.length ? acted.join('、') : '没有人'}`);
    // 「城主来过」单独一行：它不是世界内事件，混进上面任何一行都会误导
    // （既不是行动，也不是走动，更不是她跟别的居民说话）。
    if (saidTotal)
        lines.push(`- 城主来找过：${Object.entries(saidBy).map(([id, n]) => `${id} ${n} 次`).join('、')}`);
    if (moves.length) {
        const byAgent = {};
        for (const move of moves) {
            if (!move || !move.agent)
                continue;
            (byAgent[move.agent] ??= []).push(move.place ?? '?');
        }
        const parts = Object.entries(byAgent).map(([id, places]) => `${id}→${places.join('/')}`);
        if (parts.length)
            lines.push(`- 走动：${parts.join('；')}`);
    }
    if (talks.length)
        lines.push(`- 当面说话：${talks.length} 次`);
    if (letters.length)
        lines.push(`- 寄信：${letters.length} 封`);
    if (spent || earned)
        lines.push(`- 钱：花 ${spent} 元，进 ${earned} 元`);
    if (hungry.length)
        lines.push(`- 饿过：${hungry.join('、')}`);
    if (Array.isArray(facts.brokenPromises) && facts.brokenPromises.length)
        lines.push(`- 失信：${facts.brokenPromises.length} 次（${facts.brokenPromises.map((item) => `${item.agent}→${item.to}`).join('、')}）`);
    if (openTurns.length)
        lines.push(`- 没走完的回合：${openTurns.join('、')}`);
    if (badCloses.length)
        lines.push(`- 异常收尾：${badCloses.map((item) => `${item && item.agent}(${item && item.reason})`).join('、')}`);
    if (!lines.length)
        lines.push('- 今天没有记录。');
    return lines.join('\n');
}

/**
 * 检查点里那一天该怎么称呼：今天 / 昨天 / 具体日期。
 *
 * 偶遇的措辞要带「昨天」（T4.5c）：先在场者次日才知道有人来过。
 * 但检查点也可能因为上下文压力在**当天**写，所以不能写死「昨天」——那会让她以为
 * 前天的事发生在昨天。拿不准就退回具体日期，宁可啰嗦，不可说错。
 *
 * @param {string} day   检查点的日子（YYYY-MM-DD）
 * @param {string} today 今天（同一个本地日历）
 * @returns {string} 空串 = 调用方别加前缀
 */
export function relativeDayWord(day, today) {
    const valid = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
    if (!valid(day))
        return '';
    if (!valid(today))
        return day;
    if (day === today)
        return '今天';
    const from = Date.parse(`${day}T00:00:00Z`);
    const to = Date.parse(`${today}T00:00:00Z`);
    if (Number.isFinite(from) && Number.isFinite(to) && from === to - 86400000)
        return '昨天';
    return day;
}

/**
 * 按人过滤的事实（T4.3 的落地）。
 *
 * 世界级事实里有「行动：jingjing、probeagent」「走动：jingjing→…；probeagent→…」——
 * 这些进了鲸鲸的提示词，她就知道探针今天去了哪。用户定的规矩是：
 * **只知道镇上有谁；和对方有关的事必须自己经历过才知道。**
 *
 * 所以进她提示词的这一份只留三样：她自己走过的、跟她有关的说话/通信、城主来找过她。
 * 世界级那份（`renderFacts`）不动——它给控制台和观察者看，那是档案，不该被削。
 *
 * T4.5c 加第四样：**别人到场时她在**的偶遇（`facts.encounters` 里 `b === 她`）。
 * 同一次到达不重复说，按「谁 + 哪儿」去重。
 *
 * @param {object} facts  `buildFacts()` 的结果
 * @param {string} agent
 * @param {object} [options]
 * @param {(id: string) => string} [options.placeName]
 * @param {string} [options.dayWord]  「昨天」/「今天」/日期；空串就不加前缀
 * @param {boolean} [options.includeEncounters] 默认 true；对话回合不带偶遇（信息已经够多）
 * @returns {string} 空串 = 这一份没什么可说的
 */
export function renderFactsForAgent(facts, agent, { placeName, dayWord, includeEncounters = true } = {}) {
    if (!facts || typeof facts !== 'object' || !agent)
        return '';
    const where = (id) => {
        if (!id)
            return '';
        if (typeof placeName === 'function') {
            const named = placeName(id);
            if (typeof named === 'string' && named)
                return named;
        }
        return id;
    };
    const moves = (Array.isArray(facts.moves) ? facts.moves : [])
        .filter((move) => move && move.agent === agent)
        .map((move) => where(move.place))
        .filter(Boolean);
    const talks = (Array.isArray(facts.talks) ? facts.talks : [])
        .filter((talk) => talk && (talk.from === agent || talk.to === agent));
    const letters = (Array.isArray(facts.letters) ? facts.letters : [])
        .filter((letter) => letter && (letter.from === agent || letter.to === agent));
    const hungry = (Array.isArray(facts.hungry) ? facts.hungry : []).includes(agent);
    const said = Number(facts.saidBy && facts.saidBy[agent]) || 0;
    const broken = (Array.isArray(facts.brokenPromises) ? facts.brokenPromises : [])
        .filter((item) => item && item.agent === agent);
    // 只留她当见证人的那几条；同一对人同一地点只提一次。
    const encounters = (includeEncounters && Array.isArray(facts.encounters) ? facts.encounters : [])
        .filter((item) => item && item.b === agent && item.a && item.place);
    const encountered = [];
    const seen = new Set();
    for (const item of encounters) {
        const key = `${item.a}|${item.place}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        encountered.push(`你在${where(item.place)}时，${item.a} 来过`);
    }

    const lines = [];
    if (moves.length)
        lines.push(`- 你走到：${[...new Set(moves)].join('、')}`);
    if (encountered.length) {
        const prefix = typeof dayWord === 'string' && dayWord ? `${dayWord}，` : '';
        lines.push(`- ${prefix}${encountered.join('；')}`);
    }
    if (talks.length) {
        const others = [...new Set(talks.map((talk) => (talk.from === agent ? talk.to : talk.from)).filter(Boolean))];
        if (others.length)
            lines.push(`- 你跟他们说了话：${others.join('、')}（${talks.length} 次）`);
    }
    if (letters.length)
        lines.push(`- 你收到或寄出了 ${letters.length} 封信`);
    if (hungry)
        lines.push('- 你今天饿过');
    if (broken.length)
        lines.push(`- 你答应了没做到：${broken.length} 次`);
    if (said)
        lines.push(`- 城主来找过你：${said} 次`);
    return lines.join('\n');
}

/**
 * 写检查点。
 *
 * 一个文件两种内容：`facts`（代码算的，可复算）与 `diary`（她写的，不可复算）。
 * `diary` 只是**当时抄的那份快照**，日记以后被改也不会让检查点变——检查点记的是
 * 「这一刻的样子」，这正是它和日记的区别。
 */
export function writeCheckpoint(worldDir, { day, facts, diary, source, agent }) {
    const file = checkpointFile(worldDir, day);
    const existing = readJson(file) ?? {};
    const record = {
        schemaVersion: 1,
        day,
        // 谁触发的：summary（日结）/ resume（重启补写）/ pressure（上下文超阈值）
        source: source ?? existing.source ?? 'summary',
        ...(agent ? { agent } : {}),
        // 同一天可能被多次触发，只更新事实部分；已经写下的 diary 不重复覆盖，
        // 除非这次真的拿到了新内容（比如重启后才发现她其实写了）。
        facts: facts ?? existing.facts ?? null,
        factsText: facts ? renderFacts(facts) : (existing.factsText ?? ''),
        diary: typeof diary === 'string' ? diary : (existing.diary ?? ''),
        updatedAt: new Date().toISOString(),
        createdAt: existing.createdAt ?? new Date().toISOString(),
    };
    writeTextAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
    return record;
}

export function readCheckpoint(worldDir, day) {
    return readJson(checkpointFile(worldDir, day));
}

/** 某天有没有检查点（重启补写要用）。 */
export function hasCheckpoint(worldDir, day) {
    return existsSync(checkpointFile(worldDir, day));
}

/** 有检查点的日子，新的在前。 */
export function checkpointDays(worldDir, limit = 30) {
    try {
        return readdirSync(checkpointDir(worldDir))
            .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
            .map((name) => name.slice(0, -5))
            .sort()
            .reverse()
            .slice(0, limit);
    }
    catch {
        return [];
    }
}

/** 读某人的当天日记原文（她写的那份）。 */
export function readDiary(worldDir, agent, day) {
    const p = worldPathsFromDir(worldDir);
    // lint-layout-ignore: 同上（worldDir 推不出 root 时）
    return readText(p ? p.homeFile(agent, `diary/${day}.md`) : join(worldDir, 'homes', agent, 'diary', `${day}.md`));
}

/**
 * 重启补写的判定：昨天该有检查点却没有。
 *
 * 只看**上一个有活动的日子**，不是「昨天」——中途停了三天再启动，
 * 要补的是停之前的那个日子，不是日历上的昨天（那天压根没运行）。
 *
 * @param {string[]} daysWithActivity  有事件的日子（任意顺序）
 * @param {(day:string)=>boolean} has   该日子有没有检查点
 * @param {string} today                今天（不给自己补）
 */
export function staleCheckpoints({ daysWithActivity, has, today }) {
    const candidates = (daysWithActivity ?? [])
        .filter((day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day))
        .filter((day) => day !== today)
        .sort()
        .reverse();
    return candidates.filter((day) => !has(day));
}

/**
 * 上下文超阈值该不该做检查点（T2.3 的第三触发）。
 *
 * 触发点是「已经用了多少窗口」，不是「还剩多少」。阈值按窗口比例算，
 * 因为不同模型窗口差很多，写死 token 数一定会错。
 *
 * @param {number} pressureTokens 当前上下文压力
 * @param {number} contextWindow  模型窗口
 * @param {number} [ratio]        阈值比例，默认 0.7（70%）
 */
export function shouldCheckpointOnPressure({ pressureTokens, contextWindow, ratio = 0.7 }) {
    const pressure = Number(pressureTokens);
    const window = Number(contextWindow);
    const at = Number(ratio);
    if (!Number.isFinite(pressure) || !Number.isFinite(window) || window <= 0)
        return false;
    if (!Number.isFinite(at) || at <= 0 || at > 1)
        return false;
    return pressure >= window * at;
}

/** 活动的日子：从 events.jsonl 里抽出出现过的本地日。 */
export function activeDays(worldDir, timeZone) {
    const days = new Set();
    for (const record of readJsonl(worldEventsFile(worldDir))) {
        const day = dayOf(record, timeZone);
        if (day)
            days.add(day);
    }
    return [...days].sort();
}

/** 检查点文件的 mtime，测试/排错用。 */
export function checkpointMtime(worldDir, day) {
    try {
        return statSync(checkpointFile(worldDir, day)).mtimeMs;
    }
    catch {
        return undefined;
    }
}
