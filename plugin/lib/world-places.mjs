/**
 * 世界总览的只读地点投影（T55 / D-79）。
 *
 * `/world` 只需要给「建筑」卡列 id/name/kind；不把地图的坐标、道路、内部字段带出去，
 * 也不读 `/map` 路由。这样地图编辑屏坏了的时候，总览的建筑卡仍然能显示。
 * 纯函数：不改输入，坏数据不抛，旧地图没有 kind 时退成 unknown。
 */
export function placesForOverview(map) {
    const source = map && Array.isArray(map.places) ? map.places : [];
    const out = [];
    for (const place of source) {
        if (!place || typeof place !== 'object' || typeof place.id !== 'string' || !place.id.trim())
            continue;
        const id = place.id.trim();
        out.push({
            id,
            name: typeof place.name === 'string' && place.name.trim() ? place.name.trim() : id,
            kind: typeof place.kind === 'string' && place.kind.trim() ? place.kind.trim() : 'unknown',
        });
    }
    return out;
}
