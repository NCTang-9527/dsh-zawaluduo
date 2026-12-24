#!/usr/bin/env node
/**
 * 校验商品/道具数据（`worlds/<w>/items.json`）。
 *
 * 用法：
 *   node scripts/check-items.mjs                              # 校验 examples/items.example.json
 *   node scripts/check-items.mjs worlds/default/items.json    # 校验某个世界的 items.json
 *
 * 规则在 plugin/lib/items.mjs（normalizeItemsFile）：坏条目会被引擎跳过并进 errors，
 * 不崩；这个脚本把 errors 打出来，退出码 1 表示有错。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { normalizeItemsFile } from '../plugin/lib/items.mjs';

const arg = process.argv[2];
const file = arg ? resolve(arg) : fileURLToPath(new URL('../examples/items.example.json', import.meta.url));

let raw;
try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
catch (error) {
    console.error(`读不了 ${file}：${error.message}`);
    process.exit(1);
}

const result = normalizeItemsFile(raw);
console.log(`文件：${file}`);
console.log(`合法商品：${result.items.length} 个`);
for (const item of result.items)
    console.log(`  ✓ ${item.id}  ${item.name}  ¥${item.price}  ${item.kind}  effect=${item.effect.type}${item.effect.type === 'ap' ? `(+${item.effect.amount} AP)` : ''}  库存 ${item.stock}  店 ${item.shop}`);
if (result.errors.length) {
    console.error(`\n有 ${result.errors.length} 条错误：`);
    for (const e of result.errors)
        console.error(`  ✗ [${e.index}] ${e.error}`);
    process.exit(1);
}
console.log('\n✓ 全部合法');
