#!/usr/bin/env node
/**
 * sync_shared.js —— 把 cloudfunctions/_shared/*.js 同步拷贝到 5 个函数各自的 lib/ 下。
 *
 * 为什么需要：TCB 每个云函数独立打包上传，cloudfunctions/identify require 不到
 * ../_shared/xxx（打包后相对路径不存在）。约定：函数内统一 require './lib/xxx'，
 * 本脚本在部署前把 _shared 的单一真源复制过去。
 *
 * 用法：node scripts/sync_shared.js   （在项目根目录跑）
 * 幂等：重复执行结果一致；_shared 有删文件时也会把 lib/ 里的孤儿清掉。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SHARED_DIR = path.join(ROOT, 'cloudfunctions', '_shared');
const FUNCTIONS = [
  'identify', 'today', 'report', 'user', 'ops',
  'publish', 'feed_list', 'feed_op', 'map_stats', 'sec_callback',
];

function main() {
  if (!fs.existsSync(SHARED_DIR)) {
    console.error('[sync_shared] 找不到 ' + SHARED_DIR);
    process.exit(1);
  }
  const sharedFiles = fs
    .readdirSync(SHARED_DIR)
    .filter((f) => f.endsWith('.js'));

  if (sharedFiles.length === 0) {
    console.error('[sync_shared] _shared 目录里没有 .js 文件，先写共享层');
    process.exit(1);
  }

  let failed = false;
  for (const fn of FUNCTIONS) {
    const libDir = path.join(ROOT, 'cloudfunctions', fn, 'lib');
    fs.mkdirSync(libDir, { recursive: true });

    // 清孤儿（_shared 里已删的文件，lib/ 不留旧拷贝）
    for (const old of fs.readdirSync(libDir)) {
      if (old.endsWith('.js') && !sharedFiles.includes(old)) {
        fs.rmSync(path.join(libDir, old));
        console.log(`  [${fn}] 清理孤儿 lib/${old}`);
      }
    }

    for (const f of sharedFiles) {
      const src = path.join(SHARED_DIR, f);
      const dst = path.join(libDir, f);
      try {
        fs.copyFileSync(src, dst);
        console.log(`  [${fn}] lib/${f}  <- _shared/${f} (${fs.statSync(src).size} B)`);
      } catch (e) {
        console.error(`  [${fn}] 同步 ${f} 失败: ${e.message}`);
        failed = true;
      }
    }
  }

  if (failed) {
    console.error('[sync_shared] 存在失败项');
    process.exit(1);
  }

  // 自检：每个函数 lib 齐全且能 require
  for (const fn of FUNCTIONS) {
    for (const f of sharedFiles) {
      const p = path.join(ROOT, 'cloudfunctions', fn, 'lib', f);
      if (!fs.existsSync(p)) {
        console.error(`[verify] 缺文件: ${p}`);
        process.exit(1);
      }
      try {
        delete require.cache[require.resolve(p)];
        require(p);
      } catch (e) {
        // db.js 懒加载 wx-server-sdk，require 本身不应炸；炸了说明语法错误
        console.error(`[verify] require 失败 ${p}: ${e.message}`);
        process.exit(1);
      }
    }
  }
  console.log(`[sync_shared] 完成：${sharedFiles.length} 个共享模块 × ${FUNCTIONS.length} 个函数，全部就位且可 require。`);
}

main();
