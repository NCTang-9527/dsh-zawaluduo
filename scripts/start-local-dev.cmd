@echo off
rem ============================================================
rem  本机开发入口（zawaluduo-local profile）
rem
rem  为什么需要它：
rem    2026-12-02 起，宿主 desktop profile 不再安装 THE WORLD，
rem    功能测试统一在 VM（192.168.116.129）上做。
rem    这个脚本是「想在本机改 UI / 调插件」时的临时入口，平时不用开。
rem
rem  隔离点：
rem    - 用独立 profile `zawaluduo-local`，不碰 desktop 的配置；
rem    - DSH_ZAWALUDUO_HOME 指到 `%USERPROFILE%\.dsh\zawaluduo-dev`，
rem      真世界根 `%USERPROFILE%\.dsh\zawaluduo` 不会被读写；
rem    - 端口 5618，不占用 desktop 的 54661。
rem
rem  注意：
rem    本地 dev 里不要点「选择世界根目录」——那会改写共享的
rem    `%USERPROFILE%\.dsh\zawaluduo.config.json`，把真世界的根目录指到 dev 上。
rem    本脚本启动前会备份这个文件，真点错了用 .bak 还原即可。
rem
rem  用法：scripts\start-local-dev.cmd
rem ============================================================
setlocal
set "DSH_HOME_DIR=%USERPROFILE%\.dsh"
set "DEV_ROOT=%DSH_HOME_DIR%\zawaluduo-dev"
set "CFG=%DSH_HOME_DIR%\zawaluduo.config.json"
if not exist "%DEV_ROOT%" mkdir "%DEV_ROOT%"
if exist "%CFG%" copy /y "%CFG%" "%CFG%.dev-backup" >nul

set "DSH_ZAWALUDUO_HOME=%DEV_ROOT%"
set "ELECTRON_RUN_AS_NODE=1"
echo [zawaluduo-local] 世界根 = %DEV_ROOT%
echo [zawaluduo-local] 配置备份 = %CFG%.dev-backup
echo [zawaluduo-local] 不要点「选择世界根目录」；关掉窗口即停。
echo.
"D:\Software\deepseekHarness\DeepSeek Harness.exe" ^
  "D:\Software\deepseekHarness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js" ^
  --profile zawaluduo-local --host 127.0.0.1 --port 5618 --no-open
endlocal
