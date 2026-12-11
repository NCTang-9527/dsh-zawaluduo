/**
 * 生成窗户的 auth-file 条目（T04 / D-42）。
 *
 * 用法：
 *   node scripts/hash-password.mjs owner 我的口令
 *   → 打印一段 JSON，粘进 auth.json 的 users 里；口令本身不要写进文件。
 *
 * auth.json 形状：
 *   { "users": { "owner": { "salt": "…", "hash": "…" } } }
 *
 * 为什么不用明文配置：`--auth user:pass` 能用，但口令会出现在命令行/进程列表里；
 * 长期部署用 auth-file + 这个脚本。
 */
import { makeUserRecord } from '../server/lib/auth.mjs';

const user = process.argv[2];
const password = process.argv[3];

if (!user || !password) {
    console.error('用法：node scripts/hash-password.mjs <user> <password>');
    process.exit(2);
}

const record = makeUserRecord(password);
console.log(JSON.stringify({ users: { [user]: record } }, null, 2));
