/**
 * 地图格子布局的纯函数（T52 第 2–3 步 / D-79）。
 *
 * 约定：
 *   - places[].x / y 是可选的「非负整数格子坐标」；老地图没有坐标，引擎照常按 roads 走；
 *   - 自动道路只补「两个地点都有合法坐标、曼哈顿距离 1–2、两者之间原本没有任何方向的路」的相邻对；
 *   - 已存在的路（无论手动、旧数据、距离是多少）一律不覆盖；只新增缺失的双向路；
 *   - 输入数组/对象不修改，返回新数组；纯函数便于单测。
 */

/** 自动补路的最大曼哈顿距离。 */
export const AUTO_ROAD_MAX_DISTANCE = 2;

/** 坐标是否合法：非负整数（JSON 里的 number；字符串、NaN、小数、负数都不算）。 */
export function validPlaceCoord(place) {
    return Boolean(place)
        && Number.isInteger(place.x) && place.x >= 0
        && Number.isInteger(place.y) && place.y >= 0;
}

/** 两点的曼哈顿距离；任一点缺合法坐标返回 null。 */
export function manhattanDistance(a, b) {
    if (!validPlaceCoord(a) || !validPlaceCoord(b))
        return null;
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** 无向对键：A→B 与 B→A 视为同一对。 */
function pairKey(a, b) {
    return String(a) < String(b) ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * 给地图补自动道路。
 *
 * @param {Array} places 地点数组（不改）
 * @param {Array} roads  现有道路（不改）
 * @returns {{ roads: Array, added: Array<{from:string,to:string,ap:number}> }}
 *   roads：原道路 + 新增的双向路；added：本次新增的无向对（供预览/提示，一条只出现一次）
 */
export function autoRoads(places = [], roads = []) {
    const base = Array.isArray(roads) ? roads.slice() : [];
    const list = Array.isArray(places) ? places.filter((place) => place && typeof place.id === 'string' && place.id) : [];
    const existing = new Set();
    for (const road of base) {
        if (road && road.from !== undefined && road.to !== undefined)
            existing.add(pairKey(road.from, road.to));
    }
    const added = [];
    const next = base.slice();
    for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
            const a = list[i];
            const b = list[j];
            if (!validPlaceCoord(a) || !validPlaceCoord(b))
                continue;
            const distance = manhattanDistance(a, b);
            if (!(distance >= 1 && distance <= AUTO_ROAD_MAX_DISTANCE))
                continue;
            const key = pairKey(a.id, b.id);
            if (existing.has(key))
                continue;
            existing.add(key);
            added.push({ from: a.id, to: b.id, ap: distance });
            next.push({ from: a.id, to: b.id, ap: distance }, { from: b.id, to: a.id, ap: distance });
        }
    }
    return { roads: next, added };
}
