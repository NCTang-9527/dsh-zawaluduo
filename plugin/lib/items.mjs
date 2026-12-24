/**
 * 文档驱动的商品 / 道具（I 系列）纯逻辑。
 *
 * 用户（2026-12-24）定：不做商店编辑 UI；商品写在 `worlds/<w>/items.json`，
 * 用户让自己的模型照 `docs/44-商品与道具.md` 加新商品；引擎读数据、校验、执行效果。
 *
 * 只改数据能做的效果类型（第一批）：
 *   - ap：本回合行动值 +amount（受 perTurnLimit 与 capAboveBase 限制）
 *   - flavor：纯描述（use 返回 line，不新增数值）
 * 新机制（新 effect.type）要改代码；文档里写明。
 *
 * 背包：`homes/<id>/inventory.json` `{ schemaVersion:1, capacity:8, slots:{ "<itemId>": count } }`
 * 同类堆叠占 1 格；满了不能买（INVENTORY_FULL）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_BAG_CAPACITY = 8;
export const ITEM_KINDS = Object.freeze(['consumable', 'durable', 'gift', 'collectible']);
export const EFFECT_TYPES = Object.freeze(['ap', 'flavor']);
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const intIn = (value, min, max, fallback) => {
    const n = Number(value);
    if (!Number.isFinite(n))
        return fallback;
    const r = Math.round(n);
    return r >= min && r <= max ? r : fallback;
};

/** 校验并归一一条商品。返回 {ok:true,item} 或 {ok:false,error}。 */
export function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object')
        return { ok: false, error: '商品必须是一个对象' };
    const id = String(raw.id ?? '').trim();
    if (!ID_RE.test(id))
        return { ok: false, error: 'id 必须是 1–32 位小写字母/数字/下划线/连字符（如 energy-tea）' };
    const name = String(raw.name ?? '').trim();
    if (!name)
        return { ok: false, error: `${id}: 缺 name` };
    const kind = raw.kind === undefined ? 'consumable' : String(raw.kind);
    if (!ITEM_KINDS.includes(kind))
        return { ok: false, error: `${id}: kind 只能是 ${ITEM_KINDS.join(' / ')}` };
    const price = Number(raw.price);
    if (!Number.isFinite(price) || price <= 0 || price > 100000)
        return { ok: false, error: `${id}: price 必须是正数（元）` };
    const stock = raw.stock === undefined ? 5 : Number(raw.stock);
    if (!Number.isInteger(stock) || stock < 0)
        return { ok: false, error: `${id}: stock 必须是非负整数` };
    const effectRaw = raw.effect;
    if (!effectRaw || typeof effectRaw !== 'object' || !EFFECT_TYPES.includes(String(effectRaw.type)))
        return { ok: false, error: `${id}: effect.type 只能是 ${EFFECT_TYPES.join(' / ')}（新机制要改代码）` };
    let effect;
    if (effectRaw.type === 'ap') {
        const amount = intIn(effectRaw.amount, 1, 10, NaN);
        if (!Number.isFinite(amount))
            return { ok: false, error: `${id}: ap 效果需要 amount（1–10 的整数）` };
        effect = {
            type: 'ap',
            amount,
            perTurnLimit: intIn(effectRaw.perTurnLimit, 1, 10, 1),
            capAboveBase: intIn(effectRaw.capAboveBase, 0, 20, amount),
        };
    }
    else {
        effect = { type: 'flavor', line: String(effectRaw.line ?? raw.desc ?? '').trim().slice(0, 200) };
    }
    return {
        ok: true,
        item: {
            id, name, kind, price, stock,
            desc: String(raw.desc ?? '').trim().slice(0, 300),
            shop: String(raw.shop ?? 'rice-shop').trim() || 'rice-shop',
            effect,
        },
    };
}

/** 读 items.json 的内容（对象或数组）并校验；坏条目进 errors，不崩。 */
export function normalizeItemsFile(raw) {
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.items) ? raw.items : []);
    const items = [];
    const errors = [];
    const seen = new Set();
    list.forEach((entry, index) => {
        const result = normalizeItem(entry);
        if (!result.ok) {
            errors.push({ index, error: result.error });
            return;
        }
        if (seen.has(result.item.id)) {
            errors.push({ index, error: `${result.item.id}: id 重复（后一条被忽略）` });
            return;
        }
        seen.add(result.item.id);
        items.push(result.item);
    });
    return { items, errors };
}

/** 读某个世界的 items.json（不存在 → 空；坏 JSON → errors）。 */
export function loadWorldItems(worldDir) {
    const file = join(worldDir, 'items.json');
    if (!existsSync(file))
        return { items: [], errors: [] };
    try {
        const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        return normalizeItemsFile(raw);
    }
    catch (error) {
        return { items: [], errors: [{ index: -1, error: `items.json 不是合法 JSON：${error.message}` }] };
    }
}

/** 背包归一：容量默认 8；slots 只留正整数数量。 */
export function normalizeInventory(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const capacity = Number.isInteger(src.capacity) && src.capacity >= 1 && src.capacity <= 50 ? src.capacity : DEFAULT_BAG_CAPACITY;
    const slots = {};
    if (src.slots && typeof src.slots === 'object') {
        for (const [id, value] of Object.entries(src.slots)) {
            const count = Number(value);
            if (Number.isInteger(count) && count > 0 && ID_RE.test(id))
                slots[id] = count;
        }
    }
    return { schemaVersion: 1, capacity, slots };
}

/** 背包摘要（给 state / turnPrompt / 控制台用）。 */
export function bagSummary(inventory, itemDefs = []) {
    const inv = normalizeInventory(inventory);
    const byId = new Map((itemDefs || []).map((item) => [item.id, item]));
    const items = Object.entries(inv.slots).map(([id, count]) => ({ id, name: byId.get(id)?.name || id, count }));
    return { capacity: inv.capacity, used: items.length, items };
}

/** 能不能再放 qty 个 itemId（已有同 id 堆叠不算新格）。 */
export function canAddToBag(inventory, itemId, qty = 1) {
    const inv = normalizeInventory(inventory);
    if (Object.prototype.hasOwnProperty.call(inv.slots, itemId))
        return { ok: true };
    const used = Object.keys(inv.slots).length;
    if (used >= inv.capacity)
        return { ok: false, error: 'INVENTORY_FULL', message: `背包满了（${inv.capacity} 格）`, used, capacity: inv.capacity };
    return { ok: true };
}

/** 往背包加 qty 个；返回新背包（不改入参）。 */
export function addToBag(inventory, itemId, qty = 1) {
    const inv = normalizeInventory(inventory);
    inv.slots[itemId] = (inv.slots[itemId] || 0) + qty;
    return inv;
}

/** 从背包扣 qty 个；不够返回 null。 */
export function takeFromBag(inventory, itemId, qty = 1) {
    const inv = normalizeInventory(inventory);
    const have = inv.slots[itemId] || 0;
    if (have < qty)
        return null;
    if (have === qty)
        delete inv.slots[itemId];
    else
        inv.slots[itemId] = have - qty;
    return inv;
}
