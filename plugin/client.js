/**
 * THE WORLD · Client 半边（控制台）
 *
 * 分层：世界（内容）/ 角色 / 运行（服务）/ 设置（根目录、默认模型）。
 * 世界层只放世界内容；服务、模型、根目录都不进世界层。
 * 强调色取当前角色自己的颜色，只用于边框、圆点、下划线；文字一律用主题 ink。
 */
window.__ModuleLoader__.load({
    id: 'dsh-zawaluduo-console',
    factory(require) {
        const React = require('react');
        const h = React.createElement;

        const CSS = `
/* ============================================================
   THE WORLD · 暖金纸

   颜色只从 --zw-* 令牌出。--accent 是当前角色的颜色（宿主按角色注入到
   .zw-studio-scroll 的行内 style），只用于装饰：圆点、头像、色条、选中边框。
   文字和按钮底色一律走固定金色——角色色是任意的，压不住对比度。

   纸面四层，全部落在 background-image 上（不用伪元素）：
     ① 纤维  —— 硬颗粒单倍频，近看是纸，远看是哑光
     ② 云斑  —— 低频大斑，让纸面不是一块死平色
     ③ 受光  —— 左上极淡高光
     ④ 边缘  —— 四角略深，像纸边
   纤维必须是硬颗粒：多倍频软噪点在 100% 缩放下会糊成均匀灰，
   实测高频能量只有 0.39，等于没画。
   用背景层而不是伪元素，是因为伪元素在 overflow:auto 里只能 absolute
   （跟着滚）或 fixed（糊到侧栏上）；背景层 background-attachment 默认
   scroll，在滚动容器里天然「纸不动、字在滚」。
   18% 的强度已经烘进 SVG 的 alpha 通道（1.7×0.18、−0.80×0.18），
   所以这里不再叠 opacity。
   ============================================================ */
/* 令牌声明在 .zw 和 .zw-studio-scroll 两处：整页控制台的外层是
   .zw-studio-scroll（不是 .zw），只写在 .zw 上它取不到 var()，背景会整块失效。 */
.zw,.zw-studio-scroll{
--zw-paper:#f4eee2;--zw-card:#faf6ec;--zw-deep:#ebe3d3;
--zw-ink:#2a2620;--zw-soft:#635d4d;--zw-faint:#6f6857;
--zw-gold:#8a6229;--zw-gold-deep:#7a5327;--zw-cream:#fff8e8;
/* 纸上的金色文字比按钮底色要深一档：眉标 10.5px 也要过 4.5:1，
   而英雄卡底部渐变最暗处（--zw-deep）会把 #8a6229 压到 4.26。 */
--zw-gold-text:#7a5327;
--zw-line:rgba(42,38,32,.14);--zw-line-soft:rgba(42,38,32,.075);
--zw-danger:#a8442e;
--zw-serif:"Noto Serif SC","Source Han Serif SC","Songti SC",STSong,SimSun,serif;
--zw-ui:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
--zw-mono:"Cascadia Mono",Consolas,"SF Mono",ui-monospace,monospace;
/* 组件里用行内 style 引用了这几个变量（边框、选中底色），必须留着；
   缺省值给纸色，别让 var() 断链把边框变成透明。 */
--line:rgba(42,38,32,.14);
--accent-soft:rgba(138,98,41,.10);
--glow:rgba(201,168,106,.20);
/* ① 纤维：baseFrequency 1.6、单倍频、提对比；alpha 已含 24%（实测对齐原型） */
--zw-fibre:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='f'><feTurbulence type='fractalNoise' baseFrequency='1.6' numOctaves='1' seed='11' stitchTiles='stitch'/><feColorMatrix type='matrix' values='0 0 0 0 .34  0 0 0 0 .29  0 0 0 0 .23  0 0 0 .408 -.192'/></filter><rect width='180' height='180' filter='url(%23f)'/></svg>");
/* ② 云斑：低频、去饱和，alpha 已含 24%×0.55 */
--zw-cloud:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='520' height='520'><filter id='c'><feTurbulence type='fractalNoise' baseFrequency='.012 .016' numOctaves='4' seed='3'/><feColorMatrix type='saturate' values='0'/></filter><rect width='520' height='520' filter='url(%23c)' opacity='.132'/></svg>");
}
/* 深色：同一套纸，换成暖炭。纤维改成浅色，用 screen 提亮而不是压暗。 */
body[data-ds-dark-theme] .zw,body[data-ds-dark-theme] .zw-studio-scroll{
--zw-paper:#1c1a17;--zw-card:#232019;--zw-deep:#15130f;
--zw-ink:#ece5d6;--zw-soft:#a89e8b;--zw-faint:#8a8172;
--zw-gold:#d0a869;--zw-gold-deep:#c49a52;--zw-cream:#231d13;
--zw-gold-text:#d0a869;
--zw-line:rgba(236,229,214,.16);--zw-line-soft:rgba(236,229,214,.085);
--zw-danger:#e08a70;
--line:rgba(236,229,214,.16);
--accent-soft:rgba(208,168,105,.12);
--glow:rgba(208,168,105,.16);
--zw-fibre:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='f'><feTurbulence type='fractalNoise' baseFrequency='1.6' numOctaves='1' seed='11' stitchTiles='stitch'/><feColorMatrix type='matrix' values='0 0 0 0 .95  0 0 0 0 .88  0 0 0 0 .72  0 0 0 .20 -.09'/></filter><rect width='180' height='180' filter='url(%23f)'/></svg>");
--zw-cloud:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='520' height='520'><filter id='c'><feTurbulence type='fractalNoise' baseFrequency='.012 .016' numOctaves='4' seed='3'/><feColorMatrix type='saturate' values='0'/></filter><rect width='520' height='520' filter='url(%23c)' opacity='.07'/></svg>");
}

/* ---------- 0. 底座 ---------- */
.zw{position:relative;width:100%;max-width:820px;margin:0 auto;
display:flex;flex-direction:column;gap:16px;font:13px/1.68 var(--zw-ui);color:var(--zw-ink)}
.zw *{box-sizing:border-box}
.zw button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.zw input,.zw select,.zw textarea{font:inherit;color:inherit}
.zw :focus-visible{outline:2px solid var(--zw-gold);outline-offset:2px;border-radius:6px}

/* 纸：四层背景，受光/边缘用 multiply 叠在纤维之上。
   只铺在整页控制台的滚动容器上。设置页里的 .zw 只有一张卡，
   卡自己带纸面（.zw-card 有渐变 + 纤维），外面再铺一层会在宿主面板上
   留一块突兀的米色方块。 */
.zw-studio-scroll{
background-color:var(--zw-paper);
background-image:
radial-gradient(58% 42% at 14% 2%,rgba(255,252,244,.72),transparent 64%),
radial-gradient(74% 62% at 94% 98%,rgba(150,128,92,.10),transparent 70%),
radial-gradient(126% 108% at 50% 46%,transparent 58%,rgba(120,100,66,.075) 100%),
var(--zw-fibre),var(--zw-cloud);
background-size:auto,auto,auto,180px 180px,520px 520px;
background-repeat:no-repeat,no-repeat,no-repeat,repeat,repeat;
background-blend-mode:screen,multiply,multiply,normal,normal}
body[data-ds-dark-theme] .zw-studio-scroll{
background-image:
radial-gradient(58% 42% at 14% 2%,rgba(255,238,206,.055),transparent 64%),
radial-gradient(74% 62% at 94% 98%,rgba(0,0,0,.30),transparent 70%),
radial-gradient(126% 108% at 50% 46%,transparent 58%,rgba(0,0,0,.34) 100%),
var(--zw-fibre),var(--zw-cloud);
background-blend-mode:screen,normal,normal,screen,screen}

/* 整页控制台：纸铺在滚动容器上，这里只排内容。
   mainPanel 只给 flex:1，不滚也不给内边距，所以滚动和窗口 chrome 净空都自己来。 */
.zw.zw-wide{max-width:1160px;padding:22px 26px 40px}
.zw-studio-scroll{position:relative;height:100%;overflow:auto;--accent:#8a6229;
padding-top:var(--dsh-frame-top-clearance,0px);padding-bottom:0}
.zw-wide .zw-text{min-height:420px}

/* 卡面各带一层纤维：卡片和整页纸不同源，才像贴上去的纸 */
.zw-hero::before,.zw-card::before,.zw-modal::before,.zw-console-nav::before,
.zw-empty::before,.zw-tabs::before{content:"";position:absolute;inset:0;pointer-events:none;
z-index:0;border-radius:inherit;background-image:var(--zw-fibre);
background-size:190px 190px;mix-blend-mode:multiply;opacity:.5}
body[data-ds-dark-theme] .zw-hero::before,body[data-ds-dark-theme] .zw-card::before,
body[data-ds-dark-theme] .zw-modal::before,body[data-ds-dark-theme] .zw-console-nav::before,
body[data-ds-dark-theme] .zw-empty::before,body[data-ds-dark-theme] .zw-tabs::before{
mix-blend-mode:screen;opacity:.5}

/* ---------- 1. 英雄卡 ---------- */
.zw-hero{position:relative;display:flex;flex-wrap:wrap;align-items:flex-end;gap:16px;
padding:24px 26px 20px;border:1px solid var(--zw-line);border-radius:16px;
background:radial-gradient(120% 150% at 100% 0%,var(--glow),transparent 58%),
linear-gradient(180deg,var(--zw-card),var(--zw-deep));
box-shadow:0 1px 0 rgba(255,255,255,.85) inset,0 -1px 0 rgba(120,100,66,.10) inset,
0 20px 42px -36px rgba(60,44,20,.95)}
/* 内框线：一层极细的金，把标题框住，不抢戏 */
.zw-hero::after{content:"";position:absolute;inset:9px;border:1px solid rgba(138,98,41,.20);
border-radius:11px;pointer-events:none;z-index:0}
body[data-ds-dark-theme] .zw-hero{box-shadow:0 1px 0 rgba(255,255,255,.05) inset,
0 -1px 0 rgba(0,0,0,.5) inset,0 20px 42px -36px rgba(0,0,0,.9)}
body[data-ds-dark-theme] .zw-hero::after{border-color:rgba(208,168,105,.18)}
.zw-hero-main{min-width:0;flex:1 1 240px}
.zw-hero>*{position:relative;z-index:1}
.zw-eyebrow{font:500 10.5px/1 var(--zw-serif);letter-spacing:.30em;
color:var(--zw-gold-text);text-transform:uppercase}
.zw-title{font:600 27px/1.28 var(--zw-serif);letter-spacing:.03em;margin:9px 0 0;
overflow-wrap:anywhere}
.zw-state{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;
color:var(--zw-soft);margin-top:11px;flex-wrap:wrap}
.zw-dot{width:7px;height:7px;border-radius:50%;background:var(--zw-faint);opacity:.7;
display:inline-block;flex:none;vertical-align:middle}
.zw-dot.on{background:var(--accent,#8a6229);opacity:1;
box-shadow:0 0 0 3px color-mix(in srgb,var(--accent,#8a6229) 18%,transparent)}
.zw-dot.busy{animation:zw-breathe 2.6s ease-in-out infinite}
@keyframes zw-breathe{0%,100%{box-shadow:0 0 0 0 var(--glow)}50%{box-shadow:0 0 0 7px transparent}}
@media (prefers-reduced-motion:reduce){.zw *{animation:none!important;transition:none!important}}

/* ---------- 2. 按钮 ---------- */
.zw-btn{display:inline-flex;align-items:center;gap:6px;font:500 12.5px/1 var(--zw-ui);
padding:7px 13px;border-radius:9px;border:1px solid var(--zw-line);
background:var(--zw-card);color:var(--zw-ink);cursor:pointer;white-space:nowrap;
transition:border-color .16s,background .16s,transform .16s;
box-shadow:0 1px 0 rgba(255,255,255,.7) inset}
.zw-btn:hover{border-color:color-mix(in srgb,var(--zw-gold) 55%,var(--zw-line));
background:#fdfaf3;transform:translateY(-1px)}
.zw-btn:disabled{opacity:.45;cursor:default;transform:none;background:var(--zw-card)}
.zw-btn.primary{background:linear-gradient(180deg,var(--zw-gold),var(--zw-gold-deep));
border-color:var(--zw-gold-deep);color:var(--zw-cream);
box-shadow:0 8px 18px -12px rgba(90,58,14,.9)}
.zw-btn.primary:hover{filter:brightness(1.06);border-color:var(--zw-gold-deep);
background:linear-gradient(180deg,var(--zw-gold),var(--zw-gold-deep))}
.zw-btn.primary:disabled{background:var(--zw-gold-deep);color:var(--zw-cream);filter:none}
.zw-btn.danger{color:var(--zw-danger);
border-color:color-mix(in srgb,var(--zw-danger) 38%,transparent);
background:color-mix(in srgb,var(--zw-danger) 6%,var(--zw-card))}
.zw-btn.danger:hover{background:color-mix(in srgb,var(--zw-danger) 12%,var(--zw-card));
border-color:color-mix(in srgb,var(--zw-danger) 55%,transparent)}
body[data-ds-dark-theme] .zw-btn{box-shadow:0 1px 0 rgba(255,255,255,.04) inset}
body[data-ds-dark-theme] .zw-btn:hover{background:#2a2620}
.zw-power{flex:none;font:600 13px var(--zw-ui);letter-spacing:.06em;padding:9px 20px;
border-radius:999px;border:1px solid var(--zw-gold-deep);
background:linear-gradient(180deg,var(--zw-gold),var(--zw-gold-deep));color:var(--zw-cream);
cursor:pointer;box-shadow:0 8px 20px -12px rgba(90,58,14,.95);
transition:transform .15s,box-shadow .2s}
.zw-power:hover{transform:translateY(-1px)}
.zw-power.ghost{background:transparent;color:var(--zw-ink);border-color:var(--zw-line);
box-shadow:none}
.zw-power:disabled{opacity:.5;cursor:default;transform:none}

/* ---------- 3. 分区导航（整页控制台的四个区） ---------- */
.zw-console-nav{position:relative;display:flex;align-items:center;gap:4px;padding:6px;
border:1px solid var(--zw-line);border-radius:13px;
background:linear-gradient(180deg,color-mix(in srgb,var(--zw-card) 92%,#fff),
color-mix(in srgb,var(--zw-card) 70%,var(--zw-deep)));
box-shadow:0 1px 0 rgba(255,255,255,.75) inset,0 8px 16px -16px rgba(60,44,20,.9)}
body[data-ds-dark-theme] .zw-console-nav{
background:linear-gradient(180deg,var(--zw-card),var(--zw-deep));
box-shadow:0 1px 0 rgba(255,255,255,.05) inset}
.zw-console-nav>.zw-btn{position:relative;z-index:1;padding:8px 18px;border-radius:9px;
border:0;background:transparent;box-shadow:none;font:500 13px/1 var(--zw-serif);
letter-spacing:.12em;color:var(--zw-soft)}
.zw-console-nav>.zw-btn:hover{background:color-mix(in srgb,var(--zw-gold) 9%,transparent);
color:var(--zw-ink);transform:none;border:0}
.zw-console-nav>.zw-btn[aria-current="true"]{color:var(--zw-cream);
background:linear-gradient(180deg,var(--zw-gold),var(--zw-gold-deep));
box-shadow:0 8px 18px -14px rgba(80,50,10,.9)}
.zw-console-nav>.zw-input{position:relative;z-index:1;width:auto;flex:0 0 auto;
padding:6px 10px;border-radius:9px;font-size:12.3px;background:var(--zw-card)}
/* 最后一个按钮是「刷新」，不是分区——退回小幽灵按钮 */
.zw-console-nav>.zw-btn:last-child{font:500 12.3px/1 var(--zw-ui);letter-spacing:.04em;
padding:7px 12px;border:1px solid var(--zw-line);background:var(--zw-card);
color:var(--zw-soft);border-radius:9px}
.zw-console-nav>.zw-btn:last-child:hover{
border-color:color-mix(in srgb,var(--zw-gold) 55%,var(--zw-line));
background:#fdfaf3;color:var(--zw-ink)}
.zw-spacer{margin-left:auto}

/* ---------- 4. 角色内容标签 ---------- */
.zw-tabs{position:relative;display:flex;flex-wrap:wrap;gap:3px;padding:5px;
border-radius:12px;border:1px solid var(--zw-line);background:var(--zw-card)}
.zw-tab{position:relative;z-index:1;padding:7px 15px;border-radius:8px;border:0;
background:none;font:500 12.6px/1 var(--zw-serif);letter-spacing:.10em;
color:var(--zw-soft);cursor:pointer;transition:background .15s,color .15s}
.zw-tab:hover{color:var(--zw-ink);
background:color-mix(in srgb,var(--zw-gold) 8%,transparent)}
.zw-tab[aria-selected="true"]{color:var(--zw-cream);
background:linear-gradient(180deg,var(--zw-gold),var(--zw-gold-deep))}

/* ---------- 5. 布局 ---------- */
.zw-pane{display:flex;flex-direction:column;gap:14px}
.zw-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.zw-home-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;align-items:stretch}
.zw-stat-value{font:600 26px/1.15 var(--zw-serif);letter-spacing:.01em}
.zw-stat-line{display:flex;flex-wrap:wrap;gap:6px 8px;min-width:0}
.zw-usage-trend{display:flex;flex-direction:column;gap:4px;margin-top:6px;min-width:0}
.zw-usage-day{display:flex;align-items:center;gap:6px;min-width:0}
.zw-usage-daylabel{flex:0 0 auto;font-size:11.5px;color:var(--zw-soft);font-variant-numeric:tabular-nums}
.zw-usage-track{flex:1 1 auto;min-width:36px;height:6px;border-radius:999px;background:var(--zw-line-soft);overflow:hidden}
.zw-usage-fill{display:block;height:100%;border-radius:999px;background:var(--zw-gold);opacity:.82}
.zw-usage-dayvalue{flex:0 0 auto;min-width:52px;text-align:right;font-size:11.5px;color:var(--zw-soft);font-variant-numeric:tabular-nums}
.zw-pill{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--zw-line-soft);border-radius:999px;padding:3px 8px;font-size:11.5px;color:var(--zw-soft);max-width:100%;overflow-wrap:anywhere}
.zw-tile{display:flex;flex-direction:column;gap:5px;align-items:flex-start;text-align:left;min-width:0;width:100%;padding:12px 14px;border:1px solid var(--zw-line-soft);border-radius:12px;background:transparent;color:inherit;cursor:pointer;font:inherit}
.zw-tile:hover{border-color:color-mix(in srgb,var(--zw-gold) 48%,var(--zw-line));background:color-mix(in srgb,var(--zw-gold) 8%,transparent)}
.zw-tile strong{font:600 14px var(--zw-serif);letter-spacing:.02em}
.zw-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.zw-row{display:flex;justify-content:space-between;gap:12px;align-items:baseline;min-width:0}
.zw-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.zw-list{display:flex;flex-direction:column;gap:8px}

/* ---------- 6. 卡片 ---------- */
.zw-card{position:relative;border:1px solid var(--zw-line);border-radius:14px;
padding:15px 17px;
background:linear-gradient(180deg,var(--zw-card),
color-mix(in srgb,var(--zw-card) 84%,var(--zw-deep)));
display:flex;flex-direction:column;gap:9px;min-width:0;
box-shadow:0 1px 0 rgba(255,255,255,.8) inset,0 -1px 0 rgba(120,100,66,.08) inset,
0 14px 30px -26px rgba(60,44,20,.85)}
body[data-ds-dark-theme] .zw-card{box-shadow:0 1px 0 rgba(255,255,255,.045) inset,
0 14px 30px -26px rgba(0,0,0,.9)}
.zw-card>*{position:relative;z-index:1}
.zw-label{font:500 11.5px/1 var(--zw-ui);letter-spacing:.14em;color:var(--zw-soft);
display:flex;align-items:center;gap:9px;text-transform:uppercase}
.zw-label:before{content:"";width:15px;height:1px;background:var(--zw-gold);flex:none}
.zw-kv{display:flex;justify-content:space-between;gap:10px;font-size:12.5px;
padding:5px 0;border-bottom:1px solid var(--zw-line-soft)}
.zw-kv:last-of-type{border-bottom:0}
.zw-kv span:first-child{color:var(--zw-soft);flex:none}
.zw-kv span:last-child{text-align:right;overflow-wrap:anywhere;min-width:0}
.zw-meta{color:var(--zw-soft);font-size:12px}
.zw-error{color:var(--zw-danger);font-size:12.5px}
.zw-pre{white-space:pre-wrap;word-break:break-word;margin:0;
font:13px/1.92 var(--zw-serif);color:var(--zw-ink)}

/* ---------- 7. 空态与步骤 ---------- */
.zw-empty{position:relative;border:1px dashed color-mix(in srgb,var(--zw-gold) 42%,var(--zw-line));
border-radius:14px;padding:26px 22px;text-align:center;color:var(--zw-soft);
background:color-mix(in srgb,var(--zw-card) 60%,transparent)}
.zw-empty>*{position:relative;z-index:1}
.zw-empty h3{font:600 19px/1.4 var(--zw-serif);color:var(--zw-ink);margin:0 0 6px;
letter-spacing:.03em}
.zw-steps{list-style:none;padding:0;margin:16px auto 0;display:flex;flex-direction:column;
gap:10px;text-align:left;max-width:430px}
.zw-steps li{display:flex;gap:11px;align-items:flex-start;font-size:12.5px}
.zw-step-no{flex:none;width:21px;height:21px;border-radius:50%;
border:1px solid var(--zw-gold-text);color:var(--zw-gold-text);
font:600 11px/19px var(--zw-ui);text-align:center;
background:color-mix(in srgb,var(--zw-gold) 8%,transparent)}

/* ---------- 8. 表单 ---------- */
.zw-input{width:100%;font:inherit;font-size:12.6px;padding:9px 11px;border-radius:10px;
border:1px solid var(--zw-line);background:var(--zw-card);color:var(--zw-ink);outline:none;
transition:border-color .15s,box-shadow .15s;
box-shadow:0 1px 0 rgba(255,255,255,.9) inset,0 1px 2px rgba(60,44,20,.05) inset}
body[data-ds-dark-theme] .zw-input{box-shadow:0 1px 0 rgba(255,255,255,.04) inset}
.zw-input:focus{border-color:var(--zw-gold);
box-shadow:0 0 0 3px color-mix(in srgb,var(--zw-gold) 16%,transparent)}
.zw-input::placeholder{color:var(--zw-faint)}
/* 稿纸横格：26px 一拍，和 line-height 对齐；local 让格子跟着文字滚 */
.zw-text{width:100%;min-height:240px;resize:vertical;font:13px/26px var(--zw-serif);
padding:12px 15px;border:1px solid var(--zw-line);border-radius:11px;
background-color:var(--zw-card);color:var(--zw-ink);outline:none;
background-image:repeating-linear-gradient(180deg,transparent 0 25px,
var(--zw-line-soft) 25px 26px);
background-position:0 12px;background-attachment:local;
box-shadow:0 1px 0 rgba(255,255,255,.8) inset,0 1px 3px rgba(60,44,20,.05) inset}
.zw-text:focus{border-color:var(--zw-gold)}

/* ---------- 9. 列表条目 ---------- */
.zw-item{display:block;width:100%;text-align:left;border:1px solid var(--zw-line-soft);
border-radius:11px;padding:11px 13px;cursor:pointer;background:var(--zw-card);
transition:border-color .15s,background .15s,transform .15s;
box-shadow:0 1px 0 rgba(255,255,255,.85) inset}
.zw-item:hover{border-color:color-mix(in srgb,var(--zw-gold) 48%,var(--zw-line));
background:#fdfaf3;transform:translateY(-1px)}
body[data-ds-dark-theme] .zw-item:hover{background:#2a2620}
.zw-item.plain{cursor:default;background:transparent}
.zw-item.plain:hover{border-color:var(--zw-line-soft);background:transparent;transform:none}
.zw-item strong{font:600 13.5px var(--zw-serif);letter-spacing:.03em}

/* ---------- 10. 说说 ---------- */
.zw-post{position:relative;border:0;border-bottom:1px solid var(--zw-line-soft);
border-radius:0;padding:13px 2px;display:flex;flex-direction:column;gap:7px}
.zw-post:last-child{border-bottom:0}
.zw-post .zw-pre{font:13.4px/1.85 var(--zw-serif);letter-spacing:.01em}

/* ---------- 11. 相册 ---------- */
.zw-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px}
.zw-photos img{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:11px;
border:1px solid var(--zw-line-soft);display:block;
box-shadow:0 1px 0 rgba(255,255,255,.7) inset,0 10px 20px -18px rgba(60,44,20,.9)}
.zw-thumb{border:0;padding:0;background:none;cursor:zoom-in;border-radius:11px;
transition:transform .16s}
.zw-thumb:hover{transform:translateY(-2px)}

/* ---------- 12. 令牌与代码 ---------- */
.zw-token{font:12px/1.5 var(--zw-mono);word-break:break-all;background:var(--zw-deep);
padding:7px 9px;border-radius:9px;border:1px solid var(--zw-line-soft);flex:1 1 220px}

/* ---------- 13. 弹窗 ---------- */
.zw-overlay{position:fixed;inset:0;z-index:1000;background:rgba(32,27,20,.50);
display:flex;align-items:center;justify-content:center;padding:24px;
backdrop-filter:blur(2px)}
body[data-ds-dark-theme] .zw-overlay{background:rgba(0,0,0,.62)}
.zw-modal{position:relative;background:linear-gradient(180deg,var(--zw-card),var(--zw-paper));
color:var(--zw-ink);border:1px solid var(--zw-line);border-radius:16px;width:640px;
max-width:100%;max-height:82vh;display:flex;flex-direction:column;overflow:hidden;
box-shadow:0 40px 80px -40px rgba(30,22,10,.85),0 1px 0 rgba(255,255,255,.9) inset}
body[data-ds-dark-theme] .zw-modal{box-shadow:0 40px 80px -40px rgba(0,0,0,.95),
0 1px 0 rgba(255,255,255,.05) inset}
.zw-modal>*{position:relative;z-index:1}
.zw-modal-head{display:flex;align-items:center;gap:10px;padding:15px 18px;
border-bottom:1px solid var(--zw-line-soft);font:600 14px var(--zw-serif);
letter-spacing:.05em;min-width:0;
background:linear-gradient(180deg,rgba(255,253,247,.6),transparent)}
body[data-ds-dark-theme] .zw-modal-head{
background:linear-gradient(180deg,rgba(255,240,210,.04),transparent)}
.zw-modal-head .zw-title-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
min-width:0}
.zw-modal-body{flex:1;overflow:auto;padding:8px 10px}
.zw-folder{display:flex;align-items:center;gap:9px;padding:8px 10px;border-radius:9px;
cursor:pointer;font-size:13px;background:none;border:0;width:100%;text-align:left}
.zw-folder:hover{background:color-mix(in srgb,var(--zw-gold) 9%,transparent)}

/* ---------- 14. 小徽标 ---------- */
.zw-chip{display:inline-flex;align-items:center;gap:7px;font:500 12.2px var(--zw-ui);
padding:6px 12px;border-radius:999px;border:1px solid var(--zw-line);
background:var(--zw-card);color:var(--zw-soft);cursor:pointer;
transition:border-color .15s,color .15s}
.zw-chip:hover{border-color:color-mix(in srgb,var(--zw-gold) 50%,var(--zw-line));
color:var(--zw-ink)}
.zw-chip[aria-pressed="true"]{border-color:var(--accent,#8a6229);color:var(--zw-ink);
background:color-mix(in srgb,var(--accent,#8a6229) 10%,var(--zw-card))}
`;

        /**
         * 侧栏暖炭。单独一段常量，因为它不是控制台的一部分：
         * 控制台的 CSS 只活在控制台组件里（h('style', null, CSS) 随组件卸载），
         * 而侧栏是宿主的、跨面板常驻，得由插件自己挂、自己收。
         */
        const RAIL_CSS = `
/* ============================================================
   宿主侧栏：暖炭（只在 THE WORLD 控制台里）

   侧栏是宿主的共享组件，不属于本插件；这里只做一件事——把它的
   取色令牌在侧栏那一列上重指一遍，让它跟纸面控制台是一个世界。

   为什么只在控制台里变：
   对话页的主列是纯白，一条深侧栏压在白底旁边很突兀——第一版做成
   全局常驻，用户当场否了。现在改成跟着面板走：进控制台变暖炭，
   回对话/插件页就回宿主默认。

   判断「现在是不是控制台」用 :has(.zw-studio-scroll)：侧栏列和主列
   是同一个 frame 的兄弟节点，所以从 frame 往下判：
     [data-slot=root] > div:has(.zw-studio-scroll) > div:has([data-sidebar-toggle])
   前半段是 frame，后半段是侧栏列。.zw-studio-scroll 是控制台自己的
   根滚动容器，只有控制台在渲染时它才存在（对话页、插件页实测为 0 个）。

   为什么只动令牌：
   - 侧栏组件的类名带哈希（hHd-Xa_panelRow），哈希随宿主版本变，
     写类名等于给自己埋一颗下次升级就炸的雷；令牌名是公开契约
     （--dsw-specific-sidebar-*、--dsw-alias-*），换版不换名。
   - 侧栏子树引用的令牌只有 13 个，其中 9 个是颜色：
     sidebar-fill、label-primary/secondary/tertiary/caption、
     border-l3、interactive-bg-hover、button-elevated-fill、
     state-business-primary（工作区展开时的蓝图标）。
     另外 4 个是 3 个圆角半径 + 1 个内边距，不用动。

   暖炭是深底，所以这里是**在浅色宿主上强行压深**：宿主的
   label-primary 是近黑，直接拿来当文字会在暖炭上消失，所以整套
   文字色一起换。深色宿主本来就深，覆盖上去只是把冷灰调成暖炭。

   对比度：VM 真实页面 18 个文字节点全部 ≥4.5:1，最低 6.07
   （快捷键提示 12px）。底色 #221f18→#191712 纵向渐变，
   悬停/选中叠的是金 10%/13%，抬升面是白 6%。

   过渡动画（2026-12-04 补）：
   不能做成颜色淡入淡出——实测浅色 #f9fafb/#0f1115 与深色 #191712/#ece3d1
   对插时，中途 bg 与 ink 会一起穿过灰区，t=0.5 处对比度只剩 1.22:1，
   整段文字等于消失。所以调色板**瞬时切换**，动效只碰装饰层：
     ① 右边框槽里一道 2px 光段从上扫到下（只走 8px 留白槽，不压文字）
     ② 内容层从 -9px 滑到原位（只动 transform，opacity 全程 1）
   实测（定格逐帧取像素）：文字区对比度每一帧都是 13.91，完全恒定；
   光带只在 x 277–278 这两像素，x≤276 恒为底色 28。
   opacity 淡入那版对比度会塌到 1.0–4.24，已废弃。
   ============================================================ */
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div:has([data-sidebar-toggle]){
--zw-rail-ink:#ece3d1;--zw-rail-ink-2:#c4baa7;--zw-rail-ink-3:#aca28e;
--zw-rail-ink-4:#a09682;--zw-rail-gold:#c9a86a;--zw-rail-line:rgba(201,168,106,.14);

--dsw-specific-sidebar-fill:#191712;
--dsw-alias-label-primary:var(--zw-rail-ink);
--dsw-alias-label-secondary:var(--zw-rail-ink-2);
--dsw-alias-label-tertiary:var(--zw-rail-ink-3);
--dsw-alias-label-caption:var(--zw-rail-ink-4);
--dsw-alias-border-l3:var(--zw-rail-line);
--dsw-alias-interactive-bg-hover:rgba(201,168,106,.10);
--dsw-alias-interactive-bg-hover-solid:#2b2619;
--dsw-alias-button-elevated-fill:rgba(255,255,255,.06);
--dsw-alias-state-business-primary:var(--zw-rail-gold);
--dsw-alias-scrollbar-bg-l2:rgba(201,168,106,.22);
--dsw-alias-scrollbar-hover-l2:rgba(201,168,106,.36);
--dsw-focus-ring-color:var(--zw-rail-gold);

position:relative;overflow:hidden;
background-color:#191712;
background-image:linear-gradient(180deg,#221f18,#191712 62%);
border-right-color:var(--zw-rail-line);
color:var(--zw-rail-ink)}
/* 内层还铺了一层不透明的 --dsw-specific-sidebar-fill，会盖掉外层的渐变，
   所以让它透出来；文字色跟着走，免得内层还留着宿主的近黑。 */
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div:has([data-sidebar-toggle]) > div > div{
background-color:transparent;color:var(--zw-rail-ink)}

/* ============================================================
   进场：侧栏从左滑入 / 面板从上方落下 / 组件逐个拼装

   全部只动 transform，opacity 恒为 1——淡入会让文字在半透明状态
   下对比度塌到 1.x（实测），所以一个透明度都不降。

   时序（实测定格）：
     0ms    侧栏 x=-280  面板 y=-1000  hero -22  nav -22  卡1..3 -22
     200ms  侧栏 x=-28   面板 y=-87    hero -14  nav -22
     300ms  侧栏 x=-5    面板 y=-12    hero -3   nav -8   卡1 -14
     400ms  侧栏 x=0     面板 y=0      hero 0    nav -2   卡1 -3  卡2 -7  卡3 -14
     620ms  全部 0
   ============================================================ */
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div:has([data-sidebar-toggle]){
animation:zw-rail-in .40s cubic-bezier(.22,.68,.32,1) both}
@keyframes zw-rail-in{0%{transform:translateX(-100%)}100%{transform:none}}

#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"]{
animation:zw-panel-drop .38s cubic-bezier(.22,.68,.32,1) both}
@keyframes zw-panel-drop{0%{transform:translateY(-100%)}100%{transform:none}}

/* 组件逐个落位：hero → 分区导航 → 每张卡片，间隔 50ms */
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-hero{
animation:zw-piece-in .32s cubic-bezier(.22,.68,.32,1) both;animation-delay:.16s}
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-console-nav{
animation:zw-piece-in .32s cubic-bezier(.22,.68,.32,1) both;animation-delay:.22s}
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-pane > .zw-card{
animation:zw-piece-in .32s cubic-bezier(.22,.68,.32,1) both}
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-pane > .zw-card:nth-child(1){animation-delay:.26s}
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-pane > .zw-card:nth-child(2){animation-delay:.31s}
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-pane > .zw-card:nth-child(3){animation-delay:.36s}
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-pane > .zw-card:nth-child(4){animation-delay:.41s}
@keyframes zw-piece-in{0%{transform:translateY(-22px)}100%{transform:none}}

/* 两个快照的名字：只在控制台里命名，离开控制台就没有这两个名字，
   不会干扰宿主自己（或别的插件）的 View Transition。 */
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div:has([data-sidebar-toggle]){
view-transition-name:zw-rail}
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"]{
view-transition-name:zw-panel}

/* ============================================================
   退场：侧栏往右推出 / 面板往下掉 / 后面露出对话页

   靠 View Transitions 做，因为退出时 React 会在 28ms 内把控制台
   卸载干净（实测），纯 CSS 动画没有时间播完。startViewTransition
   会先拍下旧页面的快照，等回调（selectPanel）执行完再拍新页面，
   于是「后面露出下一个页面」天然成立——旧控制台在快照里继续播动画，
   真身早就没了，对话页在底下。

   两个快照分开命名：zw-rail 往右推、zw-panel 往下掉，互不牵连。
   root 快照保持不动，它就是「后面的对话页」。
   ============================================================ */
::view-transition-group(zw-rail),
::view-transition-group(zw-panel){animation:none}
::view-transition-image-pair(zw-rail),
::view-transition-image-pair(zw-panel),
::view-transition-image-pair(root){animation:none;isolation:auto}
::view-transition-old(root),
::view-transition-new(root){animation:none;mix-blend-mode:normal}

::view-transition-old(zw-rail){animation:zw-rail-out .36s cubic-bezier(.4,0,.2,1) both}
::view-transition-new(zw-rail){animation:none}
@keyframes zw-rail-out{from{transform:translateX(0)}to{transform:translateX(100%)}}

::view-transition-old(zw-panel){animation:zw-panel-fall .38s cubic-bezier(.55,0,.8,.2) both;animation-delay:.10s}
::view-transition-new(zw-panel){animation:none}
@keyframes zw-panel-fall{from{transform:translateY(0)}to{transform:translateY(100%)}}

@media (prefers-reduced-motion:reduce){
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div:has([data-sidebar-toggle]),
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"],
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > *,
#root [data-slot="root"] > div:has(.zw-studio-scroll) > div[class*="centerCol"] .zw-studio-scroll > .zw > .zw-pane > .zw-card{
animation:none}
::view-transition-old(zw-rail),
::view-transition-old(zw-panel){animation:none}
::view-transition-group(zw-rail),
::view-transition-group(zw-panel){animation-duration:0s}}
`;

        let confirmHost = null;
        /** apply 拿到的客户端 ctx；设置页要它取 layout 服务跳工作室。 */
        let ctxRef = null;
        /** 主列页的 key，必须和 `slots.register({ name: 'main', key })` 一致。 */
        const STUDIO_PANEL_ID = 'zawaluduo-studio';

        function askConfirm(options) {
            if (!confirmHost)
                return Promise.resolve(false);
            return confirmHost(options);
        }

        function api(path, params, options) {
            const query = Object.entries(params || {})
                .filter(([, v]) => v !== undefined && v !== null && v !== '')
                .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
                .join('&');
            const url = `/dsh-zawaluduo${path}${query ? '?' + query : ''}`;
            return fetch(url, { headers: { accept: 'application/json' }, ...(options || {}) }).then(async (res) => {
                let body = null;
                try {
                    body = await res.json();
                }
                catch { /* 没有 JSON 就只报状态码 */ }
                if (!res.ok) {
                    const reason = body && (body.message || body.error);
                    throw new Error(reason ? String(reason) : 'HTTP ' + res.status);
                }
                return body;
            });
        }

        function post(path, body, params) {
            return api(path, params || {}, {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify(body || {}),
            });
        }

        function fmt(iso) {
            if (!iso) return '—';
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return String(iso);
            const p = (n) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
        }

        /** token 数用「万」更顺手：2,000,000 读作 200 万，一眼知道量级。 */
        function fmtTokens(n) {
            const value = Number(n);
            if (!Number.isFinite(value) || value < 0) return '—';
            if (value < 10000) return String(Math.round(value));
            return `${(value / 10000).toFixed(value < 1000000 ? 1 : 0)} 万`;
        }

        function fmtBytes(n) {
            if (!Number.isFinite(n)) return '—';
            if (n < 1024) return `${n} B`;
            if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;            return `${(n / 1024 / 1024).toFixed(1)} MB`;
        }

        const SESSION_REASONS = {
            missing: '还没有会话',
            'workspace-mismatch': '会话的工作区对不上',
            unresolved: 'DSH 里找不到这个会话',
            'no-cwd': '会话没有工作目录',
        };
        function sessionReason(code) {
            if (!code) return '未知原因';
            return SESSION_REASONS[code] || String(code);
        }

        function sessionText(session) {
            if (!session) return '读取中…';
            if (!session.id) return '还没有会话';
            if (session.running) return '运行中';
            if (session.valid) return '已关联会话';
            return `会话失效：${sessionReason(session.reason)}`;
        }

        /** 在给定底色上选一个能读的文字色（用于强调色按钮） */
        function inkOn(hex) {
            const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
            if (!m) return '#fffaf0';
            const n = parseInt(m[1], 16);
            const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
            const lin = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
            const lum = 0.2126 * lin(ch[0]) + 0.7152 * lin(ch[1]) + 0.0722 * lin(ch[2]);
            return lum > 0.18 ? '#171512' : '#fffaf0';
        }

        /**
         * 角色工作室的共享目标：设置里的「THE WORLD」和侧栏的「角色工作室」
         * 是两个插槽、两棵 React 树，靠这份模块级状态对接——
         * 设置里点某个角色的「提示词」，把 world/agent/tab 写进这里再切主列。
         */
        const studioTarget = (() => {
            let state = { world: '', agent: '', tab: 'who' };
            const listeners = new Set();
            return {
                get: () => state,
                open(next) {
                    state = { ...state, ...next };
                    for (const listener of listeners)
                        listener(state);
                },
                subscribe(listener) {
                    listeners.add(listener);
                    return () => { listeners.delete(listener); };
                },
            };
        })();

        function Modal({ title, onClose, children, width }) {
            const ref = React.useRef(null);
            React.useEffect(() => {
                const onKey = (e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        onClose();
                        return;
                    }
                    if (e.key !== 'Tab' || !ref.current) return;
                    const nodes = [...ref.current.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
                        .filter((el) => !el.disabled);
                    if (!nodes.length) return;
                    const first = nodes[0];
                    const last = nodes[nodes.length - 1];
                    if (e.shiftKey && document.activeElement === first) {
                        e.preventDefault();
                        last.focus();
                    }
                    else if (!e.shiftKey && document.activeElement === last) {
                        e.preventDefault();
                        first.focus();
                    }
                };
                document.addEventListener('keydown', onKey, true);
                const timer = setTimeout(() => {
                    const el = ref.current && ref.current.querySelector('button,input,textarea,select');
                    if (el) el.focus();
                }, 40);
                return () => {
                    document.removeEventListener('keydown', onKey, true);
                    clearTimeout(timer);
                };
            }, [onClose]);
            return h('div', { className: 'zw-overlay', onClick: onClose },
                h('div', {
                    className: 'zw-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
                    ref, style: width ? { width } : undefined, onClick: (e) => e.stopPropagation(),
                },
                    h('div', { className: 'zw-modal-head' },
                        h('span', { className: 'zw-title-text' }, title),
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: onClose, 'aria-label': '关闭' }, '✕')),
                    children));
        }

        function Banner({ tone, text, onDismiss }) {
            const isError = tone === 'error';
            return h('div', { className: 'zw-card', role: isError ? 'alert' : 'status', 'aria-live': isError ? 'assertive' : 'polite' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: isError ? 'zw-error' : 'zw-meta' }, text),
                    h('span', { className: 'zw-spacer' }),
                    h('button', { className: 'zw-btn', onClick: onDismiss }, '知道了')));
        }

        function TokenView({ token }) {
            const [copied, setCopied] = React.useState(false);
            const copy = async () => {
                try {
                    await navigator.clipboard.writeText(token);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                }
                catch {
                    setCopied(false);
                }
            };
            return h('div', { className: 'zw-bar', style: { marginTop: 4 } },
                h('code', { className: 'zw-token' }, token),
                h('button', { className: 'zw-btn', onClick: copy }, copied ? '已复制' : '复制'));
        }

        function Kv({ k, v }) {
            return h('div', { className: 'zw-kv' }, h('span', null, k), h('span', null, String(v ?? '—')));
        }

        function Editor({ world, scope, agent, file, onSaved }) {
            const [state, setState] = React.useState({ loading: true, text: '' });
            const [dirty, setDirty] = React.useState(false);
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');

            React.useEffect(() => {
                let alive = true;
                setState({ loading: true, text: '' });
                setDirty(false);
                setError('');
                api('/file', { world, scope, agent, path: file.path }).then(
                    (json) => { if (alive) setState({ loading: false, text: json.text || '' }); },
                    (e) => { if (alive) { setState({ loading: false, text: '' }); setError(String(e.message || e)); } },
                );
                return () => { alive = false; };
            }, [world, scope, agent, file.path]);

            const save = async () => {
                setBusy(true); setError('');
                try {
                    await api('/file', { world, scope, agent, path: file.path }, {
                        method: 'PUT',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ text: state.text }),
                    });
                    setDirty(false);
                    onSaved && onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: 'zw-meta' }, file.path),
                    h('span', { className: 'zw-meta' }, `${state.text.length} 字符`),
                    h('span', { className: 'zw-spacer' }),
                    dirty ? h('span', { className: 'zw-meta' }, '未保存') : null,
                    h('button', { className: 'zw-btn primary', onClick: save, disabled: busy || !dirty }, busy ? '保存中…' : '保存')),
                h('textarea', {
                    className: 'zw-text',
                    value: state.text,
                    spellCheck: false,
                    'aria-label': file.path,
                    onChange: (e) => { setState({ loading: false, text: e.target.value }); setDirty(true); },
                }),
                error ? h('p', { className: 'zw-error' }, error) : null);
        }

        function FileList({ files, onOpen, empty }) {
            if (!files.length) return h('p', { className: 'zw-meta' }, empty);
            return h('div', { className: 'zw-list' }, files.map((f) => h('button', {
                key: f.path, type: 'button', className: 'zw-item', onClick: () => onOpen(f),
            },
                h('div', { className: 'zw-row' },
                    h('span', null, f.label || f.path),
                    h('span', { className: 'zw-meta' }, f.bytes === undefined || f.bytes === '' ? '' : fmtBytes(f.bytes))))));
        }

        function Album({ photos, world, scope, agent }) {
            const [open, setOpen] = React.useState(null);
            if (!photos.length) return h('p', { className: 'zw-meta' }, '还没有图片。');
            const href = (p) => `/dsh-zawaluduo/photo?world=${encodeURIComponent(world)}&scope=${scope}${agent ? '&agent=' + encodeURIComponent(agent) : ''}&path=${encodeURIComponent(p.rel)}`;
            return h(React.Fragment, null,
                h('div', { className: 'zw-photos' }, photos.map((p) => h('button', {
                    key: p.rel, type: 'button', className: 'zw-thumb', onClick: () => setOpen(p), title: p.name, 'aria-label': p.name,
                }, h('img', { src: href(p), alt: p.name, loading: 'lazy' })))),
                open
                    ? h(Modal, { title: open.name, onClose: () => setOpen(null), width: 'min(920px, 96vw)' },
                        h('div', { className: 'zw-modal-body', style: { padding: 16, textAlign: 'center' } },
                            h('img', {
                                src: href(open), alt: open.name,
                                style: { maxWidth: '100%', maxHeight: '68vh', borderRadius: 10, border: '1px solid var(--line)' },
                            }),
                            h('div', { className: 'zw-meta', style: { marginTop: 8 } }, `${open.rel} · ${fmtBytes(open.size)}`)))
                    : null);
        }

        function AlbumPane({ world, scope, agent }) {
            const [state, setState] = React.useState({ loading: true, photos: [], error: '' });
            React.useEffect(() => {
                let alive = true;
                setState({ loading: true, photos: [], error: '' });
                api('/album', { world, scope, agent }).then(
                    (json) => { if (alive) setState({ loading: false, photos: json.photos || [], error: '' }); },
                    (e) => { if (alive) setState({ loading: false, photos: [], error: String(e.message || e) }); },
                );
                return () => { alive = false; };
            }, [world, scope, agent]);
            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');
            if (state.error) return h('p', { className: 'zw-error' }, state.error);
            return h(Album, { photos: state.photos, world, scope, agent });
        }

        function Timeline({ world, agent, posts, onChanged }) {
            const [draft, setDraft] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');

            const submit = async () => {
                const text = draft.trim();
                if (!text || busy) return;
                setBusy(true); setError('');
                try {
                    // 控制台路由要求 ?world=&agent= 在查询串上（POST body 里的 world 不参与路由校验）。
                    const json = await post('/posts', { world, agent, text }, { world, agent });
                    setDraft('');
                    onChanged(json.posts);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            const remove = async (index) => {
                const ok = await askConfirm({
                    title: '删除说说',
                    message: '删掉这条说说？删除后不可恢复。',
                    confirmLabel: '删除',
                    danger: true,
                });
                if (!ok) return;
                try {
                    const json = await api('/posts/' + index, { world, agent }, { method: 'DELETE' });
                    onChanged(json.posts);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-card' },
                    h('textarea', {
                        className: 'zw-text', style: { minHeight: 72 },
                        placeholder: '替她写一条说说。',
                        'aria-label': '说说正文',
                        value: draft, maxLength: 4000,
                        onChange: (e) => setDraft(e.target.value),
                    }),
                    h('div', { className: 'zw-bar' },
                        h('span', { className: 'zw-meta' }, `${draft.length} / 4000`),
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !draft.trim() }, busy ? '发布中…' : '发布'))),
                error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                posts.length === 0
                    ? h('p', { className: 'zw-meta' }, '还没有说说。')
                    : h('div', { className: 'zw-list' }, posts.map((item) => h('div', { key: item.index, className: 'zw-post' },
                        h('p', { className: 'zw-pre' }, item.text),
                        h('div', { className: 'zw-row' },
                            h('span', { className: 'zw-meta' }, fmt(item.at) + (item.source ? ` · ${item.source}` : '')),
                            h('button', { className: 'zw-btn danger', onClick: () => remove(item.index) }, '删除'))))));
        }

        function AgentModel({ world, agent, models, meta, onSaved }) {
            const initial = meta && meta.model ? meta.model.provider + '::' + meta.model.model : '';
            const [choice, setChoice] = React.useState(initial);
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            React.useEffect(() => { setChoice(initial); }, [initial]);
            const save = async () => {
                const [provider, model] = choice.split('::');
                if (!provider || !model || busy) return;
                setBusy(true); setError('');
                try {
                    await post('/agent-model', { world, agent, provider, model });
                    onSaved && onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-meta', style: { wordBreak: 'break-all' } },
                    meta && meta.model ? `当前：${meta.model.provider} / ${meta.model.model}` : '当前：跟随世界默认'),
                h('div', { className: 'zw-bar' },
                    h('select', { className: 'zw-input', style: { flex: '1 1 180px' }, value: choice, 'aria-label': '角色模型', onChange: (e) => setChoice(e.target.value) },
                        h('option', { value: '' }, '跟随世界默认'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                    h('button', { className: 'zw-btn', onClick: save, disabled: busy || !choice }, busy ? '保存中…' : '保存')),
                error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null);
        }

        function DirBrowser({ onPick, onClose }) {
            const [data, setData] = React.useState(null);
            const [pathInput, setPathInput] = React.useState('');
            const [error, setError] = React.useState('');
            const [showHidden, setShowHidden] = React.useState(true);
            const [creating, setCreating] = React.useState(false);
            const [newName, setNewName] = React.useState('');
            const [busy, setBusy] = React.useState(false);

            const load = async (target, hidden) => {
                const useHidden = hidden === undefined ? showHidden : hidden;
                setError('');
                try {
                    const params = { hidden: useHidden ? '1' : '0' };
                    if (target) params.path = target;
                    const json = await api('/browse', params);
                    setData(json);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };
            React.useEffect(() => { load('', true); }, []);
            React.useEffect(() => { if (data) setPathInput(data.path || ''); }, [data]);

            const joinPath = (base, name) => {
                if (!base) return name;
                const sep = base.includes('\\') ? '\\' : '/';
                return base.endsWith(sep) ? base + name : base + sep + name;
            };

            const createFolder = async () => {
                const name = newName.trim();
                if (!name || busy || !data) return;
                setBusy(true);
                try {
                    const json = await post('/browse/mkdir', { path: data.path, name });
                    setCreating(false); setNewName('');
                    await load(json.path);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h(Modal, { title: '选择文件夹', onClose, width: 680 },
                h('div', { className: 'zw-bar', style: { padding: '10px 16px', borderBottom: '1px solid var(--line)' } },
                    h('button', { className: 'zw-btn', onClick: () => data && data.parent && load(data.parent), disabled: !data || !data.parent }, '↑ 上一级'),
                    h('input', {
                        className: 'zw-input', style: { flex: 1 }, value: pathInput, 'aria-label': '路径',
                        onChange: (e) => setPathInput(e.target.value),
                        onKeyDown: (e) => { if (e.key === 'Enter') load(pathInput); },
                    })),
                h('div', { className: 'zw-bar', style: { padding: '8px 16px', borderBottom: '1px solid var(--line)' } },
                    ((data && data.drives) || []).map((d) => h('button', { key: d, className: 'zw-btn', onClick: () => load(d) }, d)),
                    data && data.home ? h('button', { className: 'zw-btn', onClick: () => load(data.home) }, '主目录') : null,
                    h('label', { className: 'zw-meta', style: { marginLeft: 'auto', display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' } },
                        h('input', { type: 'checkbox', checked: showHidden, onChange: (e) => { const v = e.target.checked; setShowHidden(v); load(data && data.path, v); } }),
                        '显示隐藏')),
                h('div', { className: 'zw-modal-body' },
                    error ? h('p', { className: 'zw-error', style: { padding: '6px 8px' } }, error) : null,
                    ((data && data.entries) || []).map((name) => h('button', {
                        key: name, type: 'button', className: 'zw-folder',
                        style: { opacity: name.startsWith('.') ? 0.62 : 1 },
                        onClick: () => load(joinPath(data.path, name)),
                    }, h('span', { className: 'zw-dot' }), name))),
                h('div', { className: 'zw-bar', style: { padding: '10px 16px', borderTop: '1px solid var(--line)' } },
                    creating
                        ? h(React.Fragment, null,
                            h('input', {
                                className: 'zw-input', style: { flex: 1 }, autoFocus: true, placeholder: '新文件夹的名字',
                                value: newName,
                                onChange: (e) => setNewName(e.target.value),
                                onKeyDown: (e) => { if (e.key === 'Enter') createFolder(); if (e.key === 'Escape') setCreating(false); },
                            }),
                            h('button', { className: 'zw-btn primary', onClick: createFolder, disabled: busy || !newName.trim() }, busy ? '创建中…' : '创建'),
                            h('button', { className: 'zw-btn', onClick: () => { setCreating(false); setNewName(''); } }, '取消'))
                        : h(React.Fragment, null,
                            h('button', { className: 'zw-btn', onClick: () => setCreating(true), disabled: !data }, '＋ 新建文件夹'),
                            h('span', { className: 'zw-spacer' }),
                            h('button', { className: 'zw-btn', onClick: onClose }, '取消'),
                            h('button', { className: 'zw-btn primary', onClick: () => data && onPick(data.path), disabled: !data }, '用这个目录'))));
        }

        function Setup({ onDone, onCancel }) {
            const [root, setRoot] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [browsing, setBrowsing] = React.useState(false);
            const [models, setModels] = React.useState([]);
            const [selected, setSelected] = React.useState('');

            React.useEffect(() => {
                api('/config').then((c) => {
                    setRoot(c.root || c.suggestion || '');
                    if (c.model) setSelected(c.model.provider + '::' + c.model.model);
                }, () => {});
                api('/models').then((m) => setModels(m.models || []), () => {});
            }, []);

            const submit = async () => {
                if (!root.trim() || busy) return;
                setBusy(true); setError('');
                try {
                    const [provider, model] = selected.split('::');
                    await post('/config', { root: root.trim(), ...(provider && model ? { model: { provider, model } } : {}) });
                    onDone();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw' },
                h('style', null, CSS),
                onCancel ? h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onCancel }, '← 返回')) : null,
                h('div', { className: 'zw-hero' },
                    h('div', { className: 'zw-hero-main' },
                        h('div', { className: 'zw-eyebrow' }, 'THE WORLD'),
                        h('h2', { className: 'zw-title' }, '先指定世界根目录'),
                        h('div', { className: 'zw-state' }, h('span', { className: 'zw-dot' }), '目录之外的路径一律不碰'))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '根目录'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, value: root, placeholder: '点「浏览…」选一个文件夹', 'aria-label': '根目录', onChange: (e) => setRoot(e.target.value) }),
                        h('button', { className: 'zw-btn', onClick: () => setBrowsing(true) }, '浏览…')),
                    h('div', { className: 'zw-label' }, '默认模型'),
                    h('select', { className: 'zw-input', 'aria-label': '默认模型', value: selected, onChange: (e) => setSelected(e.target.value) },
                        h('option', { value: '' }, '跟随部署默认（可能不可用）'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !root.trim() }, busy ? '创建中…' : '使用这个目录'),
                        h('span', { className: 'zw-meta' }, '目录不存在会自动创建')),
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null),
                browsing ? h(DirBrowser, { onPick: (p) => { setRoot(p); setBrowsing(false); }, onClose: () => setBrowsing(false) }) : null);
        }

        /** 新建角色时就填的人设层：与 index.js 的 PERSONA_LAYERS 同 key（「名字」用显示名，不重复问）。 */
        const CREATE_PERSONA_LAYERS = [
            { key: '她是谁', hint: '一句话：她是什么样的存在。', rows: 2 },
            { key: '性格', hint: '她的脾气、偏好和小习惯。', rows: 4 },
            { key: '说话方式', hint: '口吻、句子长短、会不会用表情。', rows: 3 },
            { key: '愿景', hint: '你希望她成为什么样子。', rows: 4 },
            { key: '补充', hint: '其他想让她知道的：底线、默契、约定。', rows: 3 },
        ];

        /** 创建角色表单用的人设输入（与「她是谁」标签同一组字段，写进 persona.json / persona.md）。 */
        function CreatePersonaFields({ fields, onChange }) {
            return CREATE_PERSONA_LAYERS.map((layer) => h('div', { key: layer.key, className: 'zw-card' },
                h('div', { className: 'zw-label' }, layer.key),
                h('div', { className: 'zw-meta' }, layer.hint),
                h('textarea', {
                    className: 'zw-text',
                    'aria-label': '人设：' + layer.key,
                    placeholder: layer.hint,
                    style: { minHeight: 22 + layer.rows * 22 },
                    value: fields[layer.key] || '',
                    spellCheck: false,
                    onChange: (e) => onChange(layer.key, e.target.value),
                })));
        }

        function CreateWorld({ onDone, onCancel }) {
            const [id, setId] = React.useState('default');
            const [name, setName] = React.useState('我的世界');
            const [agentId, setAgentId] = React.useState('');
            const [agentName, setAgentName] = React.useState('');
            const [fields, setFields] = React.useState({});
            const [promptText, setPromptText] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [result, setResult] = React.useState(null);

            const submit = async () => {
                if (!id.trim() || busy) return;
                const firstAgent = agentId.trim();
                if (firstAgent && !String(fields.她是谁 || '').trim()) {
                    setError('给第一个角色填上「她是谁」——不填的话她建出来就是空白的（也可以把角色 id 留空，稍后再建）。');
                    return;
                }
                setBusy(true); setError('');
                try {
                    const json = await post('/worlds', {
                        id: id.trim(), name: name.trim() || id.trim(),
                        agentId: firstAgent, agentName: agentName.trim(),
                        ...(firstAgent ? {
                            fields: { ...fields, 名字: agentName.trim() || firstAgent },
                            ...(promptText.trim() ? { prompt: promptText } : {}),
                        } : {}),
                    });
                    setResult(json);
                    onDone && onDone(json && json.world ? json.world.id : id.trim());
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw' },
                h('style', null, CSS),
                h('div', { className: 'zw-bar' }, onCancel ? h('button', { className: 'zw-btn', onClick: onCancel }, '← 返回') : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '新建世界'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '世界 id', 'aria-label': '世界 id', value: id, onChange: (e) => setId(e.target.value) }),
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '显示名', 'aria-label': '世界显示名', value: name, onChange: (e) => setName(e.target.value) })),
                    h('div', { className: 'zw-meta' }, '顺便建第一个角色（可留空）'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '角色 id', 'aria-label': '角色 id', value: agentId, onChange: (e) => setAgentId(e.target.value) }),
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '角色名', 'aria-label': '角色名', value: agentName, onChange: (e) => setAgentName(e.target.value) })),
                    agentId.trim() ? h('div', null,
                        h('div', { className: 'zw-meta' }, '第一个角色的人设：创建时一起填，写进 persona.json / persona.md。「她是谁」必填。'),
                        h(CreatePersonaFields, { fields, onChange: (key, value) => setFields((s) => ({ ...s, [key]: value })) }),
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '提示词（她眼里的世界）'),
                            h('div', { className: 'zw-meta' }, '可选：她自己的视角——规则、地名、人物，写进 prompt.md。留空就用默认模板。'),
                            h('textarea', { className: 'zw-text', 'aria-label': '提示词（她眼里的世界）', style: { minHeight: 120 }, value: promptText, spellCheck: false, onChange: (e) => setPromptText(e.target.value) }))) : null,
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建世界')),
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                    result && result.agent
                        ? h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-meta' }, `角色 ${result.agent.name} 已建好。token 只显示这一次，关掉就找不回来了：`),
                            h(TokenView, { token: result.agent.token }))
                        : null,
                    result && result.agent && result.agent.sessionError ? h('p', { className: 'zw-error' }, '会话没建成：' + result.agent.sessionError) : null,
                    result && result.agent && result.agent.wakeError ? h('p', { className: 'zw-error' }, '唤醒失败：' + result.agent.wakeError) : null));
        }

        function NewAgent({ world, models, onCreated, onCancel }) {
            const [id, setId] = React.useState('');
            const [name, setName] = React.useState('');
            const [modelChoice, setModelChoice] = React.useState('');
            const [fields, setFields] = React.useState({});
            const [promptText, setPromptText] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [result, setResult] = React.useState(null);

            const submit = async () => {
                if (!id.trim() || busy) return;
                if (!String(fields.她是谁 || '').trim()) {
                    setError('先填「她是谁」——这一句不填，建出来的人设就是空白。');
                    return;
                }
                setBusy(true); setError('');
                try {
                    const [provider, model] = modelChoice.split('::');
                    const displayName = name.trim() || id.trim();
                    const json = await post('/agents', {
                        world, id: id.trim(), name: displayName,
                        ...(provider && model ? { model: { provider, model } } : {}),
                        fields: { ...fields, 名字: displayName },
                        ...(promptText.trim() ? { prompt: promptText } : {}),
                    });
                    setResult(json);
                    setId(''); setName(''); setFields({}); setPromptText('');
                    onCreated && onCreated();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            return h('div', { className: 'zw-pane' },
                onCancel
                    ? h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onCancel }, '← 角色列表'))
                    : null,
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '新建角色'),
                    h('div', { className: 'zw-meta' }, '填好名字、人设和提示词再创建：人设写进 persona.json / persona.md，「她是谁」必填。'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: 'id（小写字母/数字/-）', 'aria-label': '角色 id', value: id, onChange: (e) => setId(e.target.value) }),
                        h('input', { className: 'zw-input', style: { flex: 1 }, placeholder: '显示名', 'aria-label': '角色显示名', value: name, onChange: (e) => setName(e.target.value) })),
                    h('select', { className: 'zw-input', 'aria-label': '角色模型', value: modelChoice, onChange: (e) => setModelChoice(e.target.value) },
                        h('option', { value: '' }, '模型：跟随世界默认'),
                        models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                    h(CreatePersonaFields, { fields, onChange: (key, value) => setFields((s) => ({ ...s, [key]: value })) }),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '提示词（她眼里的世界）'),
                        h('div', { className: 'zw-meta' }, '可选：她自己的视角——规则、地名、人物，写进 prompt.md。留空就用默认模板。'),
                        h('textarea', { className: 'zw-text', 'aria-label': '提示词（她眼里的世界）', style: { minHeight: 120 }, value: promptText, spellCheck: false, onChange: (e) => setPromptText(e.target.value) })),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: submit, disabled: busy || !id.trim() }, busy ? '创建中…' : '创建'),
                        onCancel ? h('button', { className: 'zw-btn', onClick: onCancel }, '取消') : null),
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                    result ? h('div', null,
                        h('p', { className: 'zw-meta', style: { margin: '4px 0' } }, `已创建 ${result.agent.name}。token 只显示这一次：`),
                        h(TokenView, { token: result.token }),
                        onCancel ? h('div', { className: 'zw-bar' },
                            h('button', { className: 'zw-btn primary', onClick: onCancel }, '← 返回角色列表')) : null) : null,
                    result && result.sessionError ? h('p', { className: 'zw-error' }, '会话没建成：' + result.sessionError) : null,
                    result && result.wakeError ? h('p', { className: 'zw-error' }, '唤醒失败：' + result.wakeError) : null));
        }

        function ModalFile({ world, scope, agent, path, readOnly, onClose }) {
            const [text, setText] = React.useState(null);
            const [error, setError] = React.useState('');
            React.useEffect(() => {
                api('/file', { world, scope, agent, path }).then(
                    (json) => setText(json.text || ''),
                    (e) => setError(String(e.message || e)),
                );
            }, [world, scope, agent, path]);
            return h(Modal, { title: path, onClose },
                h('div', { className: 'zw-modal-body', style: { padding: 16 } },
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                    readOnly
                        ? (text === null ? h('p', { className: 'zw-meta' }, '读取中…') : h('p', { className: 'zw-pre' }, text))
                        : h(Editor, { world, scope, agent, file: { path, name: path } })));
        }

        function PersonaForm({ world, agent }) {
            const [state, setState] = React.useState({ loading: true, fields: {}, layers: [] });
            const [busy, setBusy] = React.useState(false);
            const [error, setError] = React.useState('');
            const [savedAt, setSavedAt] = React.useState('');
            const [preview, setPreview] = React.useState(false);
            const [rendered, setRendered] = React.useState('');

            React.useEffect(() => {
                let alive = true;
                api('/persona', { world, agent }).then(
                    (json) => { if (alive) setState({ loading: false, fields: json.fields || {}, layers: json.layers || [] }); },
                    (e) => { if (alive) { setState({ loading: false, fields: {}, layers: [] }); setError(String(e.message || e)); } },
                );
                return () => { alive = false; };
            }, [world, agent]);

            const setField = (key, value) => {
                setState((s) => ({ ...s, fields: { ...s.fields, [key]: value } }));
                setSavedAt('');
            };

            const save = async () => {
                setBusy(true); setError('');
                try {
                    const json = await post('/persona', { world, agent, fields: state.fields });
                    setRendered(json.text || '');
                    setSavedAt(new Date().toLocaleTimeString());
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            const showPreview = async () => {
                if (preview) {
                    setPreview(false);
                    return;
                }
                try {
                    const json = await api('/persona', { world, agent });
                    setRendered(json.text || '');
                    setPreview(true);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: 'zw-meta' }, '分层人设：存 persona.json，渲染成 persona.md，注入系统提示'),
                    h('span', { className: 'zw-spacer' }),
                    savedAt ? h('span', { className: 'zw-meta' }, '已保存 ' + savedAt) : null,
                    h('button', { className: 'zw-btn', onClick: showPreview, 'aria-expanded': preview }, preview ? '收起预览' : '预览渲染结果'),
                    h('button', { className: 'zw-btn primary', onClick: save, disabled: busy }, busy ? '保存中…' : '保存')),
                error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                preview
                    ? h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '她读到的'),
                        h('p', { className: 'zw-pre' }, rendered || '（空）'))
                    : null,
                state.layers.map((layer) => h('div', { key: layer.key, className: 'zw-card' },
                    h('div', { className: 'zw-label' }, layer.key),
                    h('div', { className: 'zw-meta' }, layer.hint),
                    layer.rows === 1
                        ? h('input', {
                            className: 'zw-input',
                            'aria-label': layer.key,
                            value: state.fields[layer.key] || '',
                            onChange: (e) => setField(layer.key, e.target.value),
                        })
                        : h('textarea', {
                            className: 'zw-text',
                            'aria-label': layer.key,
                            style: { minHeight: 22 + layer.rows * 22 },
                            value: state.fields[layer.key] || '',
                            spellCheck: false,
                            onChange: (e) => setField(layer.key, e.target.value),
                        }))));
        }

        function AgentView({ world, agent, agentData, models, tab, onRefresh, setNotice, onOpenFile, onDelete }) {
            const [diaryText, setDiaryText] = React.useState(null);
            React.useEffect(() => { setDiaryText(null); }, [tab, agent]);

            if (!agentData) return h('p', { className: 'zw-meta' }, '读取中…');

            if (tab === 'overview') {
                const session = agentData.session;
                const files = (agentData.files || []).filter((f) => f.group !== 'identity');
                return h('div', { className: 'zw-pane' },
                    h('div', { className: 'zw-grid' },
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '角色'),
                            h(Kv, { k: '名字', v: agentData.meta.name || agent }),
                            h(Kv, { k: 'id', v: agent }),
                            h(Kv, { k: '创建于', v: fmt(agentData.meta.createdAt) }),
                            h(Kv, { k: '会话', v: sessionText(session) })),
                        h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '内容'),
                            h(Kv, { k: '说说', v: (agentData.posts || []).length }),
                            h(Kv, { k: '日记', v: (agentData.diary || []).length }),
                            h(Kv, { k: '笔记 & 投稿', v: files.length }))),
                    h(WorldStateLine, { world, agent }),
                    h(AgentAllowanceCard, { world, agent, onChanged: () => onRefresh() }),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '模型'),
                        h(AgentModel, { world, agent, models, meta: agentData.meta, onSaved: onRefresh })),
                    agentData.meta.wakeError ? h('p', { className: 'zw-error', role: 'alert' }, '上次唤醒失败：' + agentData.meta.wakeError) : null,
                    session && session.valid
                        ? null
                        : h('div', { className: 'zw-empty' },
                            h('h3', null, '她还没有住进来'),
                            h('div', null, '点右上角的「唤醒」'),
                            h('ol', { className: 'zw-steps' },
                                h('li', null, h('span', { className: 'zw-step-no' }, '1'), '建会话，并挂进她的工作区'),
                                h('li', null, h('span', { className: 'zw-step-no' }, '2'), '她会在会话里第一次开口'),
                                h('li', null, h('span', { className: 'zw-step-no' }, '3'), '之后在「她是谁」里补全人设'))),
                    onDelete
                        ? h('div', { className: 'zw-card' },
                            h('div', { className: 'zw-label' }, '删除'),
                            h('div', { className: 'zw-meta' }, '家目录会移到 trash（可恢复），token 会被删掉；DSH 里的会话记录不动。'),
                            h('div', { className: 'zw-bar' },
                                h('button', { className: 'zw-btn danger', onClick: () => onDelete(agent) }, '删除角色')))
                        : null);
            }

            if (tab === 'who') {
                return h(PersonaForm, { world, agent });
            }

            if (tab === 'prompt') {
                return h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '提示词'),
                    h('div', { className: 'zw-meta' }, '她自己的视角：规则、地名、人物——会写进系统提示'),
                    h(Editor, { world, scope: 'agent', agent, file: { path: 'prompt.md', name: 'prompt.md' } }));
            }

            if (tab === 'diary') {
                if (diaryText) {
                    return h('div', { className: 'zw-pane' },
                        h('div', { className: 'zw-bar' },
                            h('button', { className: 'zw-btn', onClick: () => setDiaryText(null) }, '← 返回'),
                            h('span', { className: 'zw-meta' }, diaryText.date)),
                        h('p', { className: 'zw-pre', style: { border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px' } }, diaryText.text));
                }
                return h(FileList, {
                    files: (agentData.diary || []).map((d) => ({ path: d.date, date: d.date, bytes: d.bytes })),
                    empty: '还没有日记。',
                    onOpen: async (f) => {
                        try {
                            const json = await api('/diary', { world, agent, date: f.date });
                            setDiaryText({ date: f.date, text: json.text });
                        }
                        catch (e) { setNotice(String(e.message || e)); }
                    },
                });
            }

            if (tab === 'album') return h(AlbumPane, { world, scope: 'agent', agent });

            if (tab === 'posts') {
                return h(Timeline, {
                    world, agent, posts: agentData.posts || [],
                    onChanged: (posts) => onRefresh({ posts }),
                });
            }

            return h(FileList, {
                files: (agentData.files || []).filter((f) => f.group !== 'identity'),
                empty: '没有笔记或投稿。',
                onOpen: (f) => onOpenFile({ scope: 'agent', agent, path: f.path }),
            });
        }

        function serviceStatusText(svc) {
            if (!svc.available)
                return '不可用';
            if (svc.status === 'running')
                return '运行中';
            if (svc.status === 'starting')
                return '启动中';
            if (svc.status === 'external')
                return '外部运行';
            if (svc.status === 'occupied')
                return '端口被占';
            if (svc.status === 'failed')
                return '启动失败';
            return '已停止';
        }

        function ServiceList({ services, busy, onAction }) {
            const list = services || [];
            if (!list.length)
                return h('p', { className: 'zw-meta' }, '没有检测到服务。');
            const running = list.filter((svc) => svc.running).length;
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '服务'),
                h('div', { className: 'zw-list' }, list.map((svc) => h('div', { key: svc.id, className: 'zw-item plain' },
                    h('div', { className: 'zw-row' },
                        h('span', null,
                            h('span', { className: 'zw-dot' + (svc.running ? ' on' : '') }),
                            ' ',
                            svc.name,
                            svc.port ? h('span', { className: 'zw-meta' }, ` :${svc.port}`) : null,
                            svc.enabled ? null : h('span', { className: 'zw-meta' }, ' · 不随世界启停')),
                        h('span', { className: 'zw-actions' },
                            h('span', { className: 'zw-meta' }, serviceStatusText(svc)),
                            h('button', {
                                className: 'zw-btn',
                                disabled: busy || !svc.available,
                                onClick: () => onAction(svc, svc.running ? 'stop' : 'start'),
                            }, svc.running ? '停止' : '启动'))),
                    svc.reason ? h('div', { className: 'zw-meta' }, svc.reason) : null,
                    svc.external ? h('div', { className: 'zw-meta' }, '不是这个控制台启动的，停不了') : null))),
                h('div', { className: 'zw-meta' }, `服务 ${running}/${list.length} 在跑，都是 detached 子进程，DSH 退出不会带走`));
        }

        /**
         * T51 死信与故障卡（Runtime 页）。
         * 死信列表来自 GET /roster 的 deadLettersRecent（最近 24h）；累计数是 deadLettersTotal；
         * 「系统故障」读 GET /health 的 faults（与 doctor/health 同一份），空数组才显示「正常」。
         * 每条死信用原生 details 一键展开完整记录；不提供删除/重放，只读。
         */
        function RuntimeDeadLetters({ state }) {
            const info = state || {};
            const recent = Array.isArray(info.recent) ? info.recent : [];
            const faults = Array.isArray(info.faults) ? info.faults : [];
            const loading = Boolean(info.loading);
            const faultText = faults.length
                ? `${faults.length} 项待处理`
                : (info.healthOk === true ? '正常' : (loading ? '读取中…' : (info.healthOk === false ? '异常' : '读取失败')));
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '死信与故障'),
                h('div', { className: 'zw-meta' }, `最近 24 小时 ${recent.length} 条死信 · 累计 ${Number(info.total) || 0} 条`),
                h('div', { className: 'zw-meta', role: 'status' }, `系统故障：${faultText}`),
                info.trash
                    ? h('div', { className: 'zw-meta' }, `回收站：${Number(info.trash.count) || 0} 条 · ${fmtBytes(Number(info.trash.bytes) || 0)}（保留 ${info.trash.keepDays} 天 / 最多 ${info.trash.keepCount} 条）`)
                    : null,
                (info.errors || []).map((message, index) => h('p', { key: `e${index}`, className: 'zw-error', role: 'alert' }, message)),
                faults.length
                    ? h('div', { className: 'zw-list' }, faults.map((fault, index) => h('div', { key: `${fault.key || 'fault'}-${index}`, className: 'zw-item plain' },
                        h('div', { className: 'zw-row' },
                            h('span', null, fault.key || 'fault'),
                            h('span', { className: 'zw-meta' }, fmt(fault.at))),
                        fault.text ? h('div', { className: 'zw-meta' }, fault.text) : null)))
                    : null,
                recent.length
                    ? h('div', { className: 'zw-list' }, recent.map((item, index) => h('details', {
                        key: `${item.at || ''}-${item.agent || ''}-${item.slotKey || index}`,
                        className: 'zw-item plain',
                    },
                        h('summary', null, `${fmt(item.at)} · ${item.agent || '?'} · ${item.slotKey || item.slot || '?'} · ${item.error || item.code || 'unknown'}`),
                        h('pre', {
                            className: 'zw-pre',
                            style: { border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', marginTop: 8, maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap' },
                        }, JSON.stringify(item, null, 2)))))
                    : (loading ? h('p', { className: 'zw-meta' }, '读取中…') : h('p', { className: 'zw-meta' }, '最近 24 小时没有死信。')));
        }

        /**
         * T69 会话健康面板：四态（正常 / 无会话 / 中断 / 工作区不匹配）。
         * 只报告 + 给可执行操作；`workspace-mismatch` 不给一键修（会让两个角色共用上下文）。
         */
        const SESSION_HEALTH_LABEL = {
            ok: '正常',
            missing: '没有会话',
            unresolved: '会话中断',
            'workspace-mismatch': '工作区对不上',
        };
        function RuntimeSessionHealth({ world }) {
            const [state, setState] = React.useState({ loading: true, agents: [], autoReconnect: null, reconnectLimit: null, error: '' });
            const [busy, setBusy] = React.useState('');
            const [note, setNote] = React.useState('');

            const load = React.useCallback(async () => {
                try {
                    const json = await api('/session-health', { world });
                    setState({
                        loading: false,
                        agents: Array.isArray(json.agents) ? json.agents : [],
                        autoReconnect: json.autoReconnect,
                        reconnectLimit: json.reconnectLimit,
                        error: '',
                    });
                }
                catch (e) {
                    setState((prev) => ({ ...prev, loading: false, error: String(e.message || e) }));
                }
            }, [world]);
            React.useEffect(() => { load(); }, [load]);

            const repair = async (item) => {
                if (busy) return;
                const missing = item.health === 'missing';
                const ok = await askConfirm({
                    title: missing ? '为角色建会话' : '重连角色会话',
                    message: `${item.name || item.agent}：${SESSION_HEALTH_LABEL[item.health] || item.health}。`
                        + '这一步会调用 /agent-session 新建或复用会话，并顺手唤醒一次——可能花 token。继续？',
                    confirmLabel: missing ? '建会话' : '重连',
                });
                if (!ok) return;
                setBusy(item.agent); setNote('');
                try {
                    const json = await post('/agent-session', { world, agent: item.agent });
                    setNote(`${item.name || item.agent}：${json && json.ok ? '已处理' : '没有成功'}`
                        + (json && json.error ? `（${json.error}）` : '') + '，刷新健康状态看看。');
                    await load();
                }
                catch (e) {
                    setNote('处理失败：' + String(e.message || e));
                }
                finally {
                    setBusy('');
                }
            };

            const agents = state.agents || [];
            const summary = state.error
                ? '读取失败'
                : state.loading
                    ? '读取中…'
                    : agents.every((item) => item.health === 'ok') ? '全部正常' : `${agents.filter((item) => item.health !== 'ok').length} 个需要看`;
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '会话健康'),
                h('div', { className: 'zw-meta' }, `状态：${summary}（只报告，不自动修；工作区不匹配需人工核对）`),
                h('div', { className: 'zw-meta' },
                    `自动续接：${state.autoReconnect ? '开' : '关'}（每天最多 ${state.reconnectLimit ?? 2} 次）`),
                state.error ? h('p', { className: 'zw-error', role: 'alert' }, state.error) : null,
                note ? h('p', { className: 'zw-meta', role: 'status' }, note) : null,
                agents.length
                    ? h('div', { className: 'zw-list' }, agents.map((item) => {
                        const label = SESSION_HEALTH_LABEL[item.health] || item.health;
                        const canRepair = item.health === 'unresolved' || item.health === 'missing';
                        return h('div', { key: item.agent, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, `${item.name || item.agent} · ${label}`),
                                h('span', { className: 'zw-meta' }, item.running ? '运行中' : (item.sessionId ? String(item.sessionId).slice(0, 18) + '…' : '—'))),
                            item.reason ? h('div', { className: 'zw-meta' }, `原因：${sessionReason(item.reason)}`) : null,
                            item.health === 'workspace-mismatch'
                                ? h('div', { className: 'zw-meta' }, '需人工核对工作区，不能一键修（否则会共用上下文）。')
                                : null,
                            canRepair
                                ? h('button', {
                                    className: 'zw-btn', disabled: busy === item.agent, onClick: () => repair(item),
                                }, busy === item.agent ? '处理中…' : (item.health === 'missing' ? '建会话' : '重连'))
                                : null);
                    }))
                    : (state.loading ? h('p', { className: 'zw-meta' }, '读取中…') : h('p', { className: 'zw-meta' }, '这个世界还没有角色。')));
        }

        /**
         * C 系列：主人信箱卡（Runtime 页）。主 agent 主动发给主人的消息（不是回合、不花行动值）。
         * 读 GET /owner-inbox；全部已读 POST /owner-inbox {action:'readAll'}。
         */
        function OwnerInbox({ world }) {
            const [state, setState] = React.useState({ loading: true, messages: [], unread: 0, today: 0, error: '' });
            const [busy, setBusy] = React.useState(false);
            const load = React.useCallback(async () => {
                try {
                    const json = await api('/owner-inbox', { world });
                    setState({ loading: false, error: '', messages: json.messages || [], unread: json.unread || 0, today: json.today || 0, proactive: json.proactive || null, agent: json.agent || null });
                }
                catch (e) {
                    setState((prev) => ({ ...prev, loading: false, error: String(e.message || e) }));
                }
            }, [world]);
            React.useEffect(() => { load(); }, [load]);
            const readAll = async () => {
                if (busy) return;
                setBusy(true);
                try {
                    const json = await post('/owner-inbox', { action: 'readAll', world });
                    setState((prev) => ({ ...prev, messages: json.messages || [], unread: json.unread || 0, today: json.today || 0, error: '' }));
                }
                catch (e) {
                    setState((prev) => ({ ...prev, error: String(e.message || e) }));
                }
                finally { setBusy(false); }
            };
            const deliveryText = (d) => d && d.status === 'sent' ? '已发到 QQ/飞书' : (d && d.status === 'failed' ? '投递失败' + (d.error ? '：' + d.error : '') : '待投递');
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '主人信箱'),
                h('div', { className: 'zw-meta' }, `主 agent 主动发给主人的消息（不是回合、不花行动值）。未读 ${state.unread || 0} · 今天 ${state.today || 0} 条${state.proactive ? `（每天最多 ${state.proactive.maxPerDay} 条）` : ''}`),
                state.error ? h('p', { className: 'zw-error', role: 'alert' }, state.error) : null,
                h('div', { className: 'zw-bar' },
                    h('button', { className: 'zw-btn', onClick: load }, '刷新'),
                    h('button', { className: 'zw-btn', onClick: readAll, disabled: busy || !state.unread }, busy ? '处理中…' : '全部标为已读')),
                state.loading
                    ? h('p', { className: 'zw-meta' }, '读取中…')
                    : (state.messages.length
                        ? h('div', { className: 'zw-list' }, state.messages.map((m) => h('div', { key: m.id, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' }, h('span', null, fmt(m.at)), h('span', { className: 'zw-meta' }, `${m.read ? '已读' : '未读'} · ${deliveryText(m.delivery)}`)),
                            h('div', null, m.text))))
                        : h('p', { className: 'zw-meta' }, '还没有主动消息。')));
        }

        /**
         * IM 中转桥卡（Runtime 页末尾）：飞书 / QQ 里给机器人发消息 → 当前世界的主 agent。
         * 「一键配置」调 POST /im-bridge {action:'auto', world}：把 bot.access 收成只有 owner、
         * 去掉官方 dispatch、开总开关并设 autoBind 到本世界 primaryAgent；主人发第一句私聊时自动绑定。
         */
        function ImBridgeCard({ world }) {
            const [state, setState] = React.useState(null);
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState('');
            const [error, setError] = React.useState('');

            const load = React.useCallback(async () => {
                try {
                    setState(await api('/im-bridge', { world }));
                    setError('');
                }
                catch (e) { setError(String(e.message || e)); }
            }, [world]);
            React.useEffect(() => { load(); }, [load]);

            const oneClick = async () => {
                if (busy) return;
                setBusy(true); setNote(''); setError('');
                try {
                    const json = await post('/im-bridge', { action: 'auto', world });
                    setNote(json.message || '已配置');
                    await load();
                }
                catch (e) { setError(String(e.message || e)); }
                finally { setBusy(false); }
            };

            if (!state) {
                return h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '对外消息 · IM 中转桥'),
                    h('div', { className: 'zw-meta' }, error || '读取中…'));
            }
            const bots = (state.im && state.im.bots) || [];
            const bindings = state.bindings || [];
            const target = state.target || null;
            const targetValid = Boolean(target && target.valid && target.primaryAgent);
            const recent = state.recent || [];
            const unmatched = state.unmatched || [];
            const botText = bots.map((bot) => `${bot.label || bot.id}${bot.status === 1 ? '（已连接）' : '（状态 ' + bot.status + '）'}`).join('、');
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '对外消息 · IM 中转桥'),
                h('div', { className: 'zw-meta' },
                    '飞书/QQ 里给机器人发消息 → 当前世界的主 agent 用自己的会话回信（不是新会话，AP 0）。',
                    state.available ? ' 桥已挂上。' : ' 没装 @deepseek-ai/dsh-im-bundle（可选），装了才有。'),
                state.available ? h('div', null,
                    h('div', { className: 'zw-meta', role: 'status' },
                        `桥：${state.enabled ? '已开' : '未开'} · 机器人 ${bots.length} 个${botText ? '（' + botText + '）' : ''} · 绑定 ${bindings.length} 条`,
                        target && target.primaryAgent ? ` · 本世界主 agent：${target.primaryAgent}` : ' · 本世界还没配 primaryAgent'),
                    !bots.length
                        ? h('p', { className: 'zw-meta' }, '还没建机器人：先去左侧「机器人」页建一个（扫码新建，或填已有 App ID/Secret），再回来点下面的一键配置。')
                        : null,
                    !targetValid && target
                        ? h('p', { className: 'zw-error', role: 'alert' }, '这个世界的 settings.json 里还没有可用的 primaryAgent；对外通道只能给主 agent。')
                        : null,
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: oneClick, disabled: busy || !bots.length || !targetValid },
                            busy ? '配置中…' : '一键配置'),
                        h('button', { className: 'zw-btn', onClick: load }, '刷新'),
                        h('span', { className: 'zw-meta' }, '切换世界会自动配置到这里；也可手动一键：机器人只放主人 → 去掉官方 dispatch → 开桥 → 私聊第一句自动绑定到本世界主 agent')),
                    note ? h('p', { className: 'zw-meta', role: 'status' }, note) : null,
                    error ? h('p', { className: 'zw-error', role: 'alert' }, error) : null,
                    state.autoBind
                        ? h('div', { className: 'zw-meta' }, `一键配置的自动绑定目标：${state.autoBind.world} / ${state.autoBind.agent}（只对私聊的第一句生效）`)
                        : null,
                    bindings.length
                        ? h('div', { className: 'zw-list' }, bindings.map((binding) => h('div', { key: binding.chatKey, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, `${binding.world} / ${binding.agent}`),
                                h('span', { className: 'zw-meta' }, binding.valid ? '有效' : `无效：${binding.reason || 'unknown'}`)),
                            h('div', { className: 'zw-meta' }, `chat ${String(binding.chat || '').slice(0, 12)}… · users ${(binding.users || []).length} 人`))))
                        : h('p', { className: 'zw-meta' }, '还没绑定：点一键配置后，用主人账号给机器人私聊发一句就会自动接上。'),
                    recent.length
                        ? h('div', { className: 'zw-meta' }, `最近一条：${recent[0].status}${recent[0].replyPreview ? ' · ' + String(recent[0].replyPreview).replace(/\s+/g, ' ').slice(0, 80) : ''}`)
                        : null,
                    unmatched.length
                        ? h('div', { className: 'zw-meta' }, `未匹配消息 ${unmatched.length} 条（最近：${unmatched[unmatched.length - 1].chatKey}）`)
                        : null)
                    : null);
        }

        /** T75：Token 用量卡（首页用；数据来自 /clock 与 /watch）。 */
        function UsageSummaryCard({ tokens, kinds, watch, agents, loading, history }) {
            const usageResidents = tokens
                ? Object.entries(tokens.residents || {}).map(([id, total]) => ({
                    id,
                    name: ((agents.find((item) => item.id === id) || {}).name) || id,
                    total: Number(total) || 0,
                })).sort((a, b) => b.total - a.total)
                : [];
            const usageKinds = kinds
                ? Object.entries(kinds).map(([kind, row]) => ({ kind, total: Number(row && row.total) || 0 }))
                    .sort((a, b) => b.total - a.total)
                : [];
            const USAGE_KIND_LABEL = { slot: '行动钟', summary: '日结', user: '对话', manual: '手动小钟' };
            // T75 尾巴：近 7 天趋势（/clock.history，每天一个 total，缺的天补 0）。
            const usageDays = Array.isArray(history) ? history : [];
            const usageMax = Math.max(1, ...usageDays.map((item) => Number(item && item.total) || 0));
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, 'Token 用量（今天）'),
                tokens
                    ? h('div', { className: 'zw-stat-value' }, fmtTokens(tokens.used))
                    : h('div', { className: 'zw-stat-value' }, loading ? '…' : '—'),
                h('div', { className: 'zw-meta' },
                    tokens
                        ? (tokens.worldLimit ? `世界上限 ${fmtTokens(tokens.worldLimit)}` : '世界未设上限') + (tokens.over ? ' · 已超，行动钟停' : '')
                        : (loading ? '读取中…' : '读取失败')),
                usageResidents.length
                    ? h('div', { className: 'zw-stat-line' }, usageResidents.map((item) => h('span', { key: item.id, className: 'zw-pill' }, `${item.name} ${fmtTokens(item.total)}`)))
                    : null,
                usageKinds.length
                    ? h('div', { className: 'zw-stat-line' }, usageKinds.map((item) => h('span', { key: item.kind, className: 'zw-pill' }, `${USAGE_KIND_LABEL[item.kind] || item.kind} ${fmtTokens(item.total)}`)))
                    : null,
                usageDays.length
                    ? h('div', { className: 'zw-usage-trend', 'aria-label': '近 7 天 token 用量' },
                        h('div', { className: 'zw-meta' }, '近 7 天'),
                        usageDays.map((item) => {
                            const total = Number(item && item.total) || 0;
                            const width = Math.max(2, Math.round(total / usageMax * 100));
                            return h('div', { key: item.day, className: 'zw-usage-day', title: `${item.day}：${fmtTokens(total)} token` },
                                h('span', { className: 'zw-usage-daylabel' }, String(item.day || '').slice(5)),
                                h('span', { className: 'zw-usage-track' }, h('span', { className: 'zw-usage-fill', style: { width: `${width}%` } })),
                                h('span', { className: 'zw-usage-dayvalue' }, fmtTokens(total)));
                        }))
                    : null,
                h('div', { className: 'zw-meta' },
                    watch && watch.spend
                        ? `观察者 ${watch.spend.calls || 0} 次 / 约 ¥${Number(watch.spend.yuan || 0).toFixed(4)}（单列）`
                        : '观察者：今天还没花过钱（单列）'));
        }

        /** 首页：世界状态 + 今日用量 + 健康/故障/对外通讯摘要 + 快捷入口。 */
        function WorldHome({ world, worldData, onScreen }) {
            const [state, setState] = React.useState({ loading: true, clock: null, watch: null, health: null, roster: null, faults: null, im: null, errors: [] });
            const load = React.useCallback(async () => {
                const [clockR, watchR, healthR, rosterR, faultsR, imR] = await Promise.allSettled([
                    api('/clock'), api('/watch'), api('/session-health', { world }), api('/roster', { world }), api('/health'), api('/im-bridge', { world }),
                ]);
                const errors = [];
                const pick = (result, label) => {
                    if (result.status === 'fulfilled') return result.value;
                    errors.push(`${label}读取失败：${String((result.reason && result.reason.message) || result.reason)}`);
                    return null;
                };
                setState({
                    loading: false,
                    clock: pick(clockR, '用量'),
                    watch: pick(watchR, '观察者'),
                    health: pick(healthR, '会话健康'),
                    roster: pick(rosterR, '名册'),
                    faults: pick(faultsR, '故障'),
                    im: pick(imR, '对外通讯'),
                    errors,
                });
            }, [world]);
            React.useEffect(() => { load(); }, [load]);

            const agents = worldData.agents || [];
            const tokens = state.clock && state.clock.tokens ? state.clock.tokens : null;
            const kinds = state.clock && state.clock.kinds ? state.clock.kinds : {};
            const healthAgents = state.health && Array.isArray(state.health.agents) ? state.health.agents : [];
            const badHealth = healthAgents.filter((item) => item.health !== 'ok');
            const faults = state.faults && Array.isArray(state.faults.faults) ? state.faults.faults : [];
            const view = state.roster && state.roster.worlds ? (state.roster.worlds[world] || {}) : {};
            const deadRecent = Array.isArray(view.deadLettersRecent) ? view.deadLettersRecent.length : 0;
            const deadTotal = Number(view.deadLettersTotal) || 0;
            const im = state.im || {};
            const imInfo = im.im || {};
            const bots = Array.isArray(imInfo.bots) ? imInfo.bots : [];
            const onlineBots = bots.filter((bot) => bot.enabled !== false && bot.status === 1);
            const recent = Array.isArray(im.recent) && im.recent.length ? im.recent[0] : null;

            const worldState = worldData.state === 'running' ? '运行中' : '已停止';
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '首页'),
                    h('div', { className: 'zw-row', style: { alignItems: 'center' } },
                        h('div', { style: { font: '600 22px/1.2 var(--zw-serif)', letterSpacing: '.02em' } }, worldData.name || world),
                        h('span', { className: 'zw-pill' }, worldState)),
                    h('div', { className: 'zw-meta' }, `${agents.length} 个成员 · 主 agent：${worldData.primaryAgent || '未指定'}`)),
                h('div', { className: 'zw-home-grid' },
                    h(UsageSummaryCard, { tokens, kinds, watch: state.watch, agents, loading: state.loading, history: state.clock && state.clock.history }),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '会话健康'),
                        h('div', { className: 'zw-stat-value' }, state.loading ? '…' : (healthAgents.length ? (badHealth.length ? `${badHealth.length} 个需关注` : '全部正常') : '—')),
                        h('div', { className: 'zw-meta' }, healthAgents.length ? `共 ${healthAgents.length} 个角色` : '还没有角色'),
                        badHealth.length
                            ? h('div', { className: 'zw-stat-line' }, badHealth.map((item) => h('span', { key: item.agent, className: 'zw-pill' }, `${item.name || item.agent} · ${item.health}`)))
                            : null,
                        h('button', { className: 'zw-tile', onClick: () => onScreen('runtime') }, h('strong', null, '查看会话健康 →'))),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '死信与故障'),
                        h('div', { className: 'zw-stat-value' }, state.loading ? '…' : String(deadRecent)),
                        h('div', { className: 'zw-meta' }, `最近 24 小时死信 · 累计 ${deadTotal} 条`),
                        h('div', { className: 'zw-meta' },
                            `系统故障：${faults.length ? `${faults.length} 项待处理` : (state.faults && state.faults.ok === true ? '正常' : (state.loading ? '读取中…' : '读取失败'))}`)),
                    h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '对外通讯'),
                        h('div', { className: 'zw-stat-value' }, bots.length ? `${onlineBots.length}/${bots.length} 在线` : (state.loading ? '…' : '—')),
                        h('div', { className: 'zw-meta' },
                            im.enabled
                                ? `桥已开启 · 主 agent ${(im.autoBind && im.autoBind.agent) || worldData.primaryAgent || '未指定'} · 绑定 ${Array.isArray(im.bindings) ? im.bindings.length : 0} 条`
                                : (state.loading ? '读取中…' : '桥未开启')),
                        recent
                            ? h('div', { className: 'zw-meta' }, `最近回信：${recent.status}${recent.sendStatus ? ' / ' + recent.sendStatus : ''} · ${fmt(recent.updatedAt)}`)
                            : null,
                        h('button', { className: 'zw-tile', onClick: () => onScreen('runtime') }, h('strong', null, '去运行页配置 →')))),
                h('div', { className: 'zw-home-grid' },
                    h('button', { className: 'zw-tile', onClick: () => onScreen('overview') },
                        h('strong', null, '进入世界内容 →'), h('span', { className: 'zw-meta' }, '设定 · 公共相册 · 编年史 · 建筑 · 地图')),
                    h('button', { className: 'zw-tile', onClick: () => onScreen('roles') },
                        h('strong', null, '角色 →'), h('span', { className: 'zw-meta' }, `${agents.length} 个成员 · 主 agent 徽标 · 会话状态`)),
                    h('button', { className: 'zw-tile', onClick: () => onScreen('runtime') },
                        h('strong', null, '运行 →'), h('span', { className: 'zw-meta' }, '服务 · 会话健康 · 死信与故障 · IM 中转桥')),
                    h('button', { className: 'zw-tile', onClick: () => onScreen('config') },
                        h('strong', null, '设置 →'), h('span', { className: 'zw-meta' }, '主 agent · 节奏 · 经济 · 钟 · 记忆'))),
                state.errors.length
                    ? h('div', { className: 'zw-card' }, state.errors.map((message, index) => h('p', { key: index, className: 'zw-error', role: 'alert' }, message)))
                    : null);
        }

        /** 世界总览：只有世界内容（成员 / 设定 / 相册 / 世界信息） */
        function WorldOverview({ worldData, onScreen, onNewWorld }) {
            const agents = worldData.agents || [];
            const places = Array.isArray(worldData.places) ? worldData.places : [];
            const sections = [
                { key: 'settings', label: '世界设定', detail: `${(worldData.lore || []).length} 份设定 · 主文件${worldData.worldDoc && worldData.worldDoc.exists ? '已写' : '待补'}` },
                { key: 'album', label: '公共相册', detail: '点开看' },
                { key: 'chronicle', label: '编年史', detail: '按天记录大事' },
                { key: 'buildings', label: '建筑', detail: `${places.length} 个地点 · 自定义地图开发中` },
                { key: 'map', label: '地图', detail: `${places.length} 个地点` },
            ];
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-row' },
                        h('div', { className: 'zw-label' }, '成员'),
                        h('button', { className: 'zw-btn', onClick: () => onScreen(agents.length ? 'roles' : 'new-agent') }, agents.length ? `全部 ${agents.length} 个 →` : '＋ 新建角色')),
                    h('div', { className: 'zw-meta' }, agents.length ? agents.map((a) => a.name).join('、') : '还没有角色。')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界内容'),
                    h('div', { className: 'zw-list' }, sections.map((section) => h('button', {
                        key: section.key, type: 'button', className: 'zw-item', onClick: () => onScreen(section.key),
                    }, h('div', { className: 'zw-row' },
                        h('span', null, section.label),
                        h('span', { className: 'zw-meta' }, `${section.detail} · 打开 →`)))))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界'),
                    h(Kv, { k: '名字', v: worldData.name }),
                    h(Kv, { k: 'id', v: worldData.id }),
                    h(Kv, { k: '创建于', v: fmt(worldData.createdAt) }),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: onNewWorld }, '＋ 新建世界'))));
        }

        /** 角色列表：状态 + 进入 + 唤醒全部 + 新建角色 */
        function RoleList({ world, worldData, models, busy, onAgent, onBack, onRefresh, onWakeAll, onNewAgent }) {
            const agents = worldData.agents || [];
            const [statuses, setStatuses] = React.useState({});
            React.useEffect(() => {
                let alive = true;
                setStatuses({});
                (async () => {
                    const next = {};
                    await Promise.all(agents.map(async (item) => {
                        try {
                            const data = await api('/agent-status', { world, agent: item.id });
                            next[item.id] = data.session || {};
                        }
                        catch (e) {
                            next[item.id] = { valid: false, reason: String(e.message || e) };
                        }
                    }));
                    if (alive) setStatuses(next);
                })();
                return () => { alive = false; };
            }, [world, agents.length, agents.map((a) => a.id).join(',')]);
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('button', { className: 'zw-btn', onClick: onBack }, '← 总览'),
                    h('span', { className: 'zw-spacer' }),
                    h('button', { className: 'zw-btn primary', onClick: onNewAgent }, '＋ 新建角色'),
                    h('button', { className: 'zw-btn', onClick: onWakeAll, disabled: busy, title: '会给每个角色发消息，花 token' }, busy ? '唤醒中…' : '唤醒全部')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '角色列表'),
                    agents.length
                        ? h('div', { className: 'zw-list' }, agents.map((item) => {
                            const session = statuses[item.id];
                            return h('button', { key: item.id, type: 'button', className: 'zw-item', onClick: () => onAgent(item.id) },
                                h('div', { className: 'zw-row' },
                                    h('span', null,
                                        h('span', { className: 'zw-dot' + (session && session.valid ? ' on' : ''), style: { background: item.color || undefined } }),
                                        ' ',
                                        h('strong', null, item.name),
                                        h('span', { className: 'zw-meta' }, ` ${item.id}`),
                                        worldData.primaryAgent === item.id
                                            ? h('span', { className: 'zw-meta', style: { color: 'var(--zw-gold-deep)' } }, ' · 主 agent · 对外唯一入口')
                                            : null),
                                    h('span', { className: 'zw-meta' }, `${sessionText(session)} →`)));
                        }))
                        : h('p', { className: 'zw-meta' }, '还没有角色，点右上角「＋ 新建角色」开始建一个。')));
        }

        /** T72：世界设定的五层填空（shared/world.json → shared/world.md，城主段由插件保留）。 */
        function WorldFieldsForm({ world, onSaved, setError }) {
            const [state, setState] = React.useState({ loading: true, fields: {}, layers: [] });
            const [busy, setBusy] = React.useState(false);
            const [savedAt, setSavedAt] = React.useState('');
            const [preview, setPreview] = React.useState(false);
            const [rendered, setRendered] = React.useState('');

            React.useEffect(() => {
                let alive = true;
                setState({ loading: true, fields: {}, layers: [] });
                api('/world', { world }).then(
                    (json) => { if (alive) setState({ loading: false, fields: json.worldFields || {}, layers: json.worldLayers || [] }); },
                    (e) => { if (alive) { setState({ loading: false, fields: {}, layers: [] }); setError(String(e.message || e)); } },
                );
                return () => { alive = false; };
            }, [world]);

            const setField = (key, value) => {
                setState((s) => ({ ...s, fields: { ...s.fields, [key]: value } }));
                setSavedAt('');
            };

            const save = async () => {
                setBusy(true); setError('');
                try {
                    const json = await post('/world', { world, fields: state.fields }, { world });
                    setRendered(json.text || '');
                    setSavedAt(new Date().toLocaleTimeString());
                    if (onSaved) onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };

            const showPreview = async () => {
                if (preview) {
                    setPreview(false);
                    return;
                }
                try {
                    const json = await api('/world', { world });
                    setRendered(json.worldPreview || '');
                    setPreview(true);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            if (state.loading) return h('p', { className: 'zw-meta' }, '读取中…');
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('span', { className: 'zw-meta' }, '分层填空：存 shared/world.json，渲染成 shared/world.md；「城主」段由插件维护，不会被覆盖'),
                    h('span', { className: 'zw-spacer' }),
                    savedAt ? h('span', { className: 'zw-meta' }, '已保存 ' + savedAt) : null,
                    h('button', { className: 'zw-btn', onClick: showPreview, 'aria-expanded': preview }, preview ? '收起预览' : '预览模型读到的'),
                    h('button', { className: 'zw-btn primary', onClick: save, disabled: busy }, busy ? '保存中…' : '保存')),
                preview
                    ? h('div', { className: 'zw-card' },
                        h('div', { className: 'zw-label' }, '模型读到的世界设定'),
                        h('p', { className: 'zw-pre' }, rendered || '（空）'))
                    : null,
                state.layers.map((layer) => h('div', { key: layer.key, className: 'zw-card' },
                    h('div', { className: 'zw-label' }, layer.key),
                    h('div', { className: 'zw-meta' }, layer.hint),
                    layer.rows === 1
                        ? h('input', {
                            className: 'zw-input',
                            'aria-label': layer.key,
                            value: state.fields[layer.key] || '',
                            onChange: (e) => setField(layer.key, e.target.value),
                        })
                        : h('textarea', {
                            className: 'zw-text',
                            'aria-label': layer.key,
                            style: { minHeight: 22 + layer.rows * 22 },
                            value: state.fields[layer.key] || '',
                            spellCheck: false,
                            onChange: (e) => setField(layer.key, e.target.value),
                        }))));
        }

        /** 世界设定：分层世界设定（world.json → world.md）+ 设定文件（lore/*.md） */
        function WorldSettings({ world, worldData, onBack, onRefresh, onOpenFile, setError }) {
            const lore = worldData.lore || [];
            const [name, setName] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const create = async () => {
                const raw = name.trim();
                if (!raw || busy) return;
                const file = raw.endsWith('.md') ? raw : `${raw}.md`;
                if (/[\\/:*?"<>|]/.test(file) || file === '.md') {
                    setError('文件名不合法');
                    return;
                }
                setBusy(true);
                try {
                    await api('/file', { world, scope: 'world', path: `lore/${file}` }, {
                        method: 'PUT',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ text: `# ${file.replace(/\.md$/i, '')}\n\n` }),
                    });
                    setName('');
                    onRefresh();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setBusy(false);
                }
            };
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界设定'),
                    h(WorldFieldsForm, { world, onSaved: onRefresh, setError })),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '设定文件'),
                    lore.length
                        ? h(FileList, { files: lore, empty: '', onOpen: (f) => onOpenFile({ scope: 'world', path: f.path }) })
                        : h('p', { className: 'zw-meta' }, '还没有设定文件。lore/ 下的每一份都会以索引形式注入她的提示词。'),
                    h('div', { className: 'zw-bar' },
                        h('input', {
                            className: 'zw-input', style: { flex: 1 }, placeholder: '新设定文件名，比如 地理.md',
                            'aria-label': '新设定文件名',
                            value: name,
                            onChange: (e) => setName(e.target.value),
                            onKeyDown: (e) => { if (e.key === 'Enter') create(); },
                        }),
                        h('button', { className: 'zw-btn', onClick: create, disabled: busy || !name.trim() }, busy ? '新建中…' : '新建'))));
        }

        /** 编年史：一天一个文件，只读；观察者写，主人只能读与「升格」。 */
        function WorldChronicle({ world, onBack, setError }) {
            const [state, setState] = React.useState({ loading: true, days: [], day: null, text: '', entries: [], lastDay: null });
            const [note, setNote] = React.useState('');
            const [evidence, setEvidence] = React.useState('');

            const load = async (day) => {
                try {
                    const json = await api('/chronicle', { world, day });
                    setState({
                        loading: false,
                        days: json.days || [],
                        day: json.day || null,
                        text: json.text || '',
                        entries: json.entries || [],
                        lastDay: json.lastDay || null,
                    });
                }
                catch (e) {
                    setState({ loading: false, days: [], day: null, text: '', entries: [], lastDay: null });
                    setError(String(e.message || e));
                }
            };
            React.useEffect(() => { load(); }, [world]);

            /**
             * T34：升格一条进 `shared/lore/<topic>.md`。
             *
             * 只做「搬过去」这一件事：不自动升格（叙事污染，D-15），也不改原文。
             * topic 形状由后端校验（`[a-z0-9-]{1,32}`），这里只做输入。
             */
            const promote = async (entry) => {
                if (!entry || !entry.anchor) {
                    setNote('这一条没有锚点，升格不了');
                    return;
                }
                // `window.prompt` 在部分 webview 里被禁用会**抛异常**而不是回 null，
                // 所以包一层：按钮点下去最坏是「没输入」，不能是「这一页崩了」。
                let topic = '';
                try {
                    topic = window.prompt('升格到 lore/<topic>.md —— topic 只能用小写字母、数字、连字符：', '') || '';
                }
                catch {
                    topic = '';
                }
                if (!topic) {
                    setNote('没有填 topic，取消升格');
                    return;
                }
                setNote('');
                try {
                    const json = await post('/chronicle/promote', {
                        world, day: state.day, anchor: entry.anchor, topic: topic.trim(),
                    });
                    setNote(json.already ? `已经升格过：${json.path}` : `已写入 ${json.path}`);
                }
                catch (e) {
                    setNote(String(e.message || e));
                }
            };

            /** 点「证据」跳回原文：改过的正文会返回 sourceChanged（T30 的同一套口径）。 */
            const showEvidence = async () => {
                const match = /m1\.[A-Za-z0-9_-]+/.exec(state.text || '');
                if (!match) {
                    setEvidence('这一天没有可跳转的证据');
                    return;
                }
                try {
                    const json = await api('/chronicle/ref', { world, ref: match[0] });
                    setEvidence(json.text || '（原文为空）');
                }
                catch (e) {
                    setEvidence(String(e.message || e));
                }
            };

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '编年史'),
                    h('div', { className: 'zw-meta' }, state.days.length
                        ? `已有 ${state.days.length} 天记录，点日期切换。观察者每晚 00:10 写前一天。`
                        : '还没有记录。等观察者会话接上后由它写入。'),
                    state.lastDay ? h('div', { className: 'zw-meta' }, `增量游标：已经写到 ${state.lastDay}`) : null,
                    state.days.length
                        ? h('div', { className: 'zw-bar' }, state.days.map((d) => h('button', {
                            key: d, className: 'zw-btn',
                            style: d === state.day ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined,
                            onClick: () => load(d),
                        }, d)))
                        : null,
                    // 条目列表：每条一个「升格」按钮。锚点是唯一可靠的定位方式。
                    state.entries.length
                        ? h('div', { style: { marginTop: 8 } },
                            state.entries.map((entry, index) => h('div', {
                                key: entry.anchor || `e${index}`,
                                className: 'zw-bar',
                                style: { alignItems: 'center' },
                            },
                                h('span', { className: 'zw-meta', style: { flex: 1 } }, entry.summary || '（无标题）'),
                                entry.anchor
                                    ? h('button', { className: 'zw-btn', onClick: () => promote(entry) }, '升格')
                                    : null)))
                        : null,
                    state.entries.length
                        ? h('div', { className: 'zw-bar' },
                            h('button', { className: 'zw-btn', onClick: showEvidence }, '看第一条证据的原文'))
                        : null,
                    note ? h('p', { className: 'zw-meta', role: 'status' }, note) : null,
                    evidence
                        ? h('pre', {
                            className: 'zw-pre',
                            style: { border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', maxHeight: 220, overflow: 'auto' },
                        }, evidence)
                        : null,
                    state.loading
                        ? h('p', { className: 'zw-meta' }, '读取中…')
                        : h('pre', {
                            className: 'zw-pre',
                            style: { border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', maxHeight: 420, overflow: 'auto' },
                        }, state.text || '（这一天还没有记录）')));
        }

        /** 建筑卡（T55）：只读地点列表，不提供编辑；数据来自 GET /world 的 places，不依赖 /map。 */
        function WorldBuildings({ worldData, onBack }) {
            const places = Array.isArray(worldData.places) ? worldData.places : [];
            const kindName = (kind) => ({ home: '家', shop: '店铺', workplace: '工作场所', scenery: '风景' }[kind] || kind || '其他');
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '建筑'),
                    h('div', { className: 'zw-meta' }, `${places.length} 个地点 · 自定义地图开发中`),
                    places.length
                        ? h('div', { className: 'zw-list' }, places.map((place) => h('div', { key: place.id, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, place.name || place.id),
                                h('span', { className: 'zw-meta' }, `${place.id} · ${kindName(place.kind)}`)))))
                        : h('p', { className: 'zw-meta' }, '还没有地点；第一次有人行动时会自动生成。')));
        }

        /**
         * T52 第 2–4 步：格子坐标与自动道路（与 plugin/lib/map-layout.mjs 同一规则）。
         * 坐标只认非负整数；曼哈顿距离 1–2 且原本两方向都没路时，补一对双向路；已有路不覆盖。
         */
        function mapCoordValid(place) {
            return Boolean(place) && Number.isInteger(place.x) && place.x >= 0 && Number.isInteger(place.y) && place.y >= 0;
        }
        function autoMapRoads(places, roads) {
            const base = Array.isArray(roads) ? roads.slice() : [];
            const list = (Array.isArray(places) ? places : []).filter((p) => p && typeof p.id === 'string' && p.id);
            const pairKey = (a, b) => (String(a) < String(b) ? `${a}|${b}` : `${b}|${a}`);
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
                    if (!mapCoordValid(a) || !mapCoordValid(b))
                        continue;
                    const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
                    if (!(distance >= 1 && distance <= 2))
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
        const MAP_KIND_COLORS = { home: '#b98a2f', shop: '#c96a2b', workplace: '#3b76b8', scenery: '#3e8d6b', unknown: '#777' };

        /** 地图：地点 + 道路 + T52 格子视图。 */
        function WorldMap({ world, onBack, setError }) {
            const [state, setState] = React.useState({ loading: true, places: [], roads: [], start: '' });
            const [newPlace, setNewPlace] = React.useState({ id: '', name: '', kind: 'scenery', x: '', y: '' });
            const [newRoad, setNewRoad] = React.useState({ from: '', to: '', ap: '2' });
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState('');
            const [viewMode, setViewMode] = React.useState('list');
            const [selectedId, setSelectedId] = React.useState('');
            const [coordDraft, setCoordDraft] = React.useState({});

            const load = async () => {
                try {
                    const json = await api('/map', { world });
                    const map = json.map || { places: [], roads: [] };
                    setState({ loading: false, places: map.places || [], roads: map.roads || [], start: map.start || '' });
                    setCoordDraft({});
                    setSelectedId('');
                    setViewMode('list');
                }
                catch (e) {
                    setState({ loading: false, places: [], roads: [], start: '' });
                    setError(String(e.message || e));
                }
            };
            React.useEffect(() => { load(); }, [world]);

            const save = async (places, roads) => {
                setBusy(true); setNote('');
                try {
                    const auto = autoMapRoads(places, roads);
                    const json = await post('/map', { places, roads: auto.roads, start: state.start || (places[0] && places[0].id) }, { world });
                    setState({ ...state, places, roads: auto.roads });
                    setNote(`已保存：${json.places} 个地点、${json.roads} 条路${auto.added.length ? `（自动补 ${auto.added.length} 对相邻道路）` : ''}`);
                    return true;
                }
                catch (e) {
                    setNote(String(e.message || e));
                    return false;
                }
                finally {
                    setBusy(false);
                }
            };

            const parseCoordText = (raw) => {
                const text = String(raw ?? '').trim();
                if (text === '')
                    return undefined;
                const value = Number(text);
                return Number.isInteger(value) && value >= 0 ? value : NaN;
            };
            const coordValue = (place, axis) => (coordDraft[place.id] && coordDraft[place.id][axis] !== undefined
                ? coordDraft[place.id][axis] : String(place[axis] ?? ''));
            const setCoordValue = (place, axis, value) => setCoordDraft((prev) => ({
                ...prev,
                [place.id]: {
                    x: prev[place.id]?.x ?? String(place.x ?? ''),
                    y: prev[place.id]?.y ?? String(place.y ?? ''),
                    [axis]: value,
                },
            }));
            const savePlaceCoords = async (place) => {
                const xs = coordValue(place, 'x').trim();
                const ys = coordValue(place, 'y').trim();
                if ((xs === '') !== (ys === '')) {
                    setNote('x、y 要么都填，要么都留空');
                    return;
                }
                const next = { ...place };
                if (xs === '') {
                    delete next.x;
                    delete next.y;
                }
                else {
                    const x = Number(xs);
                    const y = Number(ys);
                    if (!Number.isInteger(x) || x < 0 || !Number.isInteger(y) || y < 0) {
                        setNote('x、y 只能填非负整数（格子坐标）');
                        return;
                    }
                    next.x = x;
                    next.y = y;
                }
                const ok = await save(state.places.map((p) => (p.id === place.id ? next : p)), state.roads);
                if (ok) {
                    setCoordDraft((prev) => {
                        const copy = { ...prev };
                        delete copy[place.id];
                        return copy;
                    });
                }
            };

            const addPlace = () => {
                const id = newPlace.id.trim();
                const name = newPlace.name.trim();
                if (!/^[a-z0-9_-]+$/.test(id)) {
                    setNote('地点 id 只能用小写字母、数字、-、_');
                    return;
                }
                if (!name) {
                    setNote('地点要有名字');
                    return;
                }
                const xs = String(newPlace.x ?? '').trim();
                const ys = String(newPlace.y ?? '').trim();
                let coords = {};
                if (xs !== '' || ys !== '') {
                    const x = parseCoordText(xs);
                    const y = parseCoordText(ys);
                    if (!Number.isInteger(x) || x < 0 || !Number.isInteger(y) || y < 0) {
                        setNote('x、y 要么都填非负整数，要么都留空');
                        return;
                    }
                    coords = { x, y };
                }
                save([...state.places, { id, name, kind: newPlace.kind, ...coords }], state.roads);
                setNewPlace({ id: '', name: '', kind: 'scenery', x: '', y: '' });
            };

            const addRoad = () => {
                const from = newRoad.from;
                const to = newRoad.to;
                const ap = Number(newRoad.ap);
                if (!from || !to || from === to) {
                    setNote('选两个不同的地点');
                    return;
                }
                if (!Number.isInteger(ap) || ap < 1 || ap > 9) {
                    setNote('距离是 1–9 的行动值');
                    return;
                }
                const exists = state.roads.some((r) => (r.from === from && r.to === to) || (r.from === to && r.to === from));
                if (exists) {
                    setNote('这两个地点之间已经有路了');
                    return;
                }
                save(state.places, [...state.roads, { from, to, ap }, { from: to, to: from, ap }]);
            };

            const removePlace = (id) => save(state.places.filter((p) => p.id !== id), state.roads.filter((r) => r.from !== id && r.to !== id));
            const removeRoad = (from, to) => save(state.places, state.roads.filter((r) => !((r.from === from && r.to === to) || (r.from === to && r.to === from))));

            // 道路是双向存的，列表里只显示一次
            const pairs = [];
            const seen = new Set();
            for (const road of state.roads) {
                const key = [road.from, road.to].sort().join('|');
                if (seen.has(key))
                    continue;
                seen.add(key);
                pairs.push(road);
            }
            const nameOf = (id) => (state.places.find((p) => p.id === id) || { name: id }).name;
            const autoPreview = autoMapRoads(state.places, state.roads).added;
            const positioned = state.places.filter(mapCoordValid);
            const gridReady = state.places.length > 0 && positioned.length === state.places.length;
            const maxX = positioned.reduce((max, p) => Math.max(max, p.x), 0);
            const maxY = positioned.reduce((max, p) => Math.max(max, p.y), 0);
            const selectedPlace = state.places.find((p) => p.id === selectedId) || null;
            const kindName = (kind) => ({ home: '家', shop: '商店', workplace: '工作', scenery: '景' }[kind] || kind || '其他');

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' },
                    h('button', { className: 'zw-btn', onClick: onBack }, '← 总览'),
                    h('span', { className: 'zw-spacer' }),
                    h('button', { className: 'zw-btn' + (viewMode === 'list' ? ' primary' : ''), onClick: () => setViewMode('list'), disabled: busy }, '列表'),
                    h('button', {
                        className: 'zw-btn' + (viewMode === 'grid' ? ' primary' : ''),
                        onClick: () => setViewMode('grid'),
                        disabled: busy || !gridReady,
                        title: gridReady ? '按坐标显示格子视图' : '有地点没填 x,y，请切到列表补坐标',
                    }, '格子'),
                    busy ? h('span', { className: 'zw-meta' }, '保存中…') : null),
                !gridReady ? h('div', { className: 'zw-meta' }, '格子视图不可用：还有地点没填 x、y（非负整数）；请切到列表编辑坐标。') : null,
                viewMode === 'grid' && gridReady ? h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '格子视图'),
                    h('div', { style: { display: 'grid', gridTemplateColumns: `repeat(${maxX + 1}, minmax(64px, 1fr))`, gap: 6, overflowX: 'auto', padding: 4 } },
                        positioned.map((place) => h('button', {
                            key: place.id,
                            type: 'button',
                            title: `${place.name}（${place.id}）· ${place.kind} · (${place.x},${place.y})`,
                            onClick: () => setSelectedId(place.id),
                            style: {
                                gridColumn: place.x + 1,
                                gridRow: place.y + 1,
                                minHeight: 54,
                                padding: '8px 6px',
                                border: selectedId === place.id ? '2px solid var(--accent)' : '1px solid transparent',
                                borderRadius: 10,
                                background: MAP_KIND_COLORS[place.kind] || MAP_KIND_COLORS.unknown,
                                color: '#fff',
                                cursor: 'pointer',
                                fontWeight: 600,
                            },
                        }, place.name))),
                    h('div', { className: 'zw-meta' }, '颜色按类型：家 / 商店 / 工作 / 景。点格子选中查看。'),
                    selectedPlace
                        ? h('div', { className: 'zw-meta' }, `已选：${selectedPlace.name}（${selectedPlace.id}）· ${kindName(selectedPlace.kind)} · 坐标 (${selectedPlace.x}, ${selectedPlace.y})`)
                        : h('div', { className: 'zw-meta' }, '点一个格子选中。'),
                    h('div', { className: 'zw-meta' }, '格子只读展示；坐标与道路请在列表里编辑。')) : null,
                viewMode === 'list' ? h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '地点'),
                    state.places.length
                        ? h('div', { className: 'zw-list' }, state.places.map((place) => h('div', { key: place.id, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, `${place.name}（${place.id}）`, h('span', { className: 'zw-meta' }, ` · ${place.kind}${mapCoordValid(place) ? ` · (${place.x},${place.y})` : ' · 未填坐标'}`)),
                                h('span', { className: 'zw-actions' },
                                    h('input', { className: 'zw-input', style: { flex: '0 0 66px' }, type: 'number', min: 0, step: 1, placeholder: 'x', 'aria-label': `${place.id} 的 x 坐标`, value: coordValue(place, 'x'), onChange: (e) => setCoordValue(place, 'x', e.target.value), disabled: busy }),
                                    h('input', { className: 'zw-input', style: { flex: '0 0 66px' }, type: 'number', min: 0, step: 1, placeholder: 'y', 'aria-label': `${place.id} 的 y 坐标`, value: coordValue(place, 'y'), onChange: (e) => setCoordValue(place, 'y', e.target.value), disabled: busy }),
                                    h('button', { className: 'zw-btn', onClick: () => savePlaceCoords(place), disabled: busy }, '存坐标'),
                                    h('button', { className: 'zw-btn danger', onClick: () => removePlace(place.id), disabled: busy }, '删'))))))
                        : h('p', { className: 'zw-meta' }, '还没有地点；第一次有人行动时会自动生成。'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: '0 0 120px' }, placeholder: 'id', 'aria-label': '新地点 id', value: newPlace.id, onChange: (e) => setNewPlace({ ...newPlace, id: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 120px' }, placeholder: '名字', 'aria-label': '新地点名字', value: newPlace.name, onChange: (e) => setNewPlace({ ...newPlace, name: e.target.value }) }),
                        h('select', { className: 'zw-input', style: { flex: '0 0 130px' }, 'aria-label': '地点类型', value: newPlace.kind, onChange: (e) => setNewPlace({ ...newPlace, kind: e.target.value }) },
                            h('option', { value: 'scenery' }, '景'),
                            h('option', { value: 'shop' }, '商店'),
                            h('option', { value: 'workplace' }, '工作'),
                            h('option', { value: 'home' }, '家')),
                        h('input', { className: 'zw-input', style: { flex: '0 0 82px' }, type: 'number', min: 0, step: 1, placeholder: 'x（可选）', 'aria-label': '新地点 x 坐标', value: newPlace.x, onChange: (e) => setNewPlace({ ...newPlace, x: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '0 0 82px' }, type: 'number', min: 0, step: 1, placeholder: 'y（可选）', 'aria-label': '新地点 y 坐标', value: newPlace.y, onChange: (e) => setNewPlace({ ...newPlace, y: e.target.value }) }),
                        h('button', { className: 'zw-btn', onClick: addPlace, disabled: busy }, '＋ 地点')),
                    h('div', { className: 'zw-meta' }, 'x、y 可选，非负整数；两个地点都有坐标且曼哈顿距离 ≤2 时，保存会自动补双向路（已有路不覆盖）。'),
                    note ? h('p', { className: 'zw-meta', role: 'status' }, note) : null) : null,
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '道路'),
                    autoPreview.length ? h('div', { style: { marginBottom: 10 } },
                        h('div', { className: 'zw-label' }, '自动道路预览'),
                        h('div', { className: 'zw-meta' }, `按坐标将自动补 ${autoPreview.length} 对双向路（保存时生效；已有路不覆盖）：`),
                        h('div', { className: 'zw-list' }, autoPreview.map((road) => h('div', { key: `${road.from}-${road.to}`, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, `${nameOf(road.from)} ↔ ${nameOf(road.to)}`),
                                h('span', { className: 'zw-meta' }, `自动 · ${road.ap} 行动值`)))))) : null,
                    pairs.length
                        ? h('div', { className: 'zw-list' }, pairs.map((road) => h('div', { key: `${road.from}-${road.to}`, className: 'zw-item plain' },
                            h('div', { className: 'zw-row' },
                                h('span', null, `${nameOf(road.from)} ↔ ${nameOf(road.to)}`),
                                h('span', { className: 'zw-actions' },
                                    h('span', { className: 'zw-meta' }, `${road.ap} 行动值`),
                                    h('button', { className: 'zw-btn danger', onClick: () => removeRoad(road.from, road.to), disabled: busy }, '删'))))))
                        : h('p', { className: 'zw-meta' }, '还没有路。'),
                    h('div', { className: 'zw-bar' },
                        h('select', { className: 'zw-input', style: { flex: '1 1 120px' }, 'aria-label': '从', value: newRoad.from, onChange: (e) => setNewRoad({ ...newRoad, from: e.target.value }) },
                            h('option', { value: '' }, '从…'),
                            state.places.map((p) => h('option', { key: p.id, value: p.id }, p.name))),
                        h('select', { className: 'zw-input', style: { flex: '1 1 120px' }, 'aria-label': '到', value: newRoad.to, onChange: (e) => setNewRoad({ ...newRoad, to: e.target.value }) },
                            h('option', { value: '' }, '到…'),
                            state.places.map((p) => h('option', { key: p.id, value: p.id }, p.name))),
                        h('input', { className: 'zw-input', style: { flex: '0 0 100px' }, placeholder: '1–9', 'aria-label': '距离', value: newRoad.ap, onChange: (e) => setNewRoad({ ...newRoad, ap: e.target.value }) }),
                        h('button', { className: 'zw-btn', onClick: addRoad, disabled: busy }, '＋ 路'))));
        }

        /** 角色当前的世界状态：位置、行动值、米钱邮票。 */
        /** T74：按人零花卡（角色概览）。单独设置 / 改回世界默认 / 一次性发放。 */
        function AgentAllowanceCard({ world, agent, onChanged }) {
            const [state, setState] = React.useState({ loading: true, info: null, error: '' });
            const [ownText, setOwnText] = React.useState('');
            const [grantText, setGrantText] = React.useState('');
            const [busy, setBusy] = React.useState('');
            const [note, setNote] = React.useState('');

            const load = React.useCallback(async () => {
                try {
                    const json = await api('/agent-allowance', { world, agent });
                    const info = json.allowance || null;
                    setState({ loading: false, info, error: '' });
                    setOwnText(info && info.own !== null && info.own !== undefined ? String(info.own) : '');
                }
                catch (e) {
                    setState({ loading: false, info: null, error: String(e.message || e) });
                }
            }, [world, agent]);
            React.useEffect(() => { load(); }, [load]);

            const save = async (value) => {
                if (busy) return;
                setBusy('set'); setNote('');
                try {
                    const json = await post('/agent-allowance', { world, agent, allowance: value }, { world, agent });
                    const info = json.allowance || null;
                    setState({ loading: false, info, error: '' });
                    setOwnText(info && info.own !== null && info.own !== undefined ? String(info.own) : '');
                    setNote(value === null ? '已改回跟世界默认' : '已保存，下一次日结生效');
                    if (onChanged) onChanged();
                }
                catch (e) {
                    setNote(String(e.message || e));
                }
                finally {
                    setBusy('');
                }
            };

            const grant = async () => {
                const amount = Number(grantText);
                if (!Number.isFinite(amount) || amount <= 0) {
                    setNote('发放金额要大于 0');
                    return;
                }
                const ok = await askConfirm({
                    title: '一次性发放零花',
                    message: `直接给「${agent}」的账上加 ¥${amount}（只发这一次，不改每天零花，也不动日结）。继续？`,
                    confirmLabel: '发放',
                });
                if (!ok) return;
                setBusy('grant'); setNote('');
                try {
                    const json = await post('/agent-allowance', { world, agent, grant: amount }, { world, agent });
                    setGrantText('');
                    setNote(`已发放 ¥${json.grant ? json.grant.amount : amount}，现在 ¥${json.grant ? json.grant.money : '—'}`);
                    await load();
                    if (onChanged) onChanged();
                }
                catch (e) {
                    setNote(String(e.message || e));
                }
                finally {
                    setBusy('');
                }
            };

            if (state.loading) return h('div', { className: 'zw-card' }, h('div', { className: 'zw-label' }, '零花'), h('p', { className: 'zw-meta' }, '读取中…'));
            if (state.error) return h('div', { className: 'zw-card' }, h('div', { className: 'zw-label' }, '零花'), h('p', { className: 'zw-error', role: 'alert' }, state.error));
            const info = state.info || { own: null, effective: 0, worldDefault: 0 };
            const own = info.own !== null && info.own !== undefined;
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '零花'),
                h('div', { className: 'zw-meta' },
                    own ? `单独设置：每天 ¥${info.own}（世界默认 ¥${info.worldDefault}）` : `跟世界默认：每天 ¥${info.worldDefault}`),
                h('div', { className: 'zw-meta' }, `当前每天发：¥${info.effective}；日结时自动发到她的账上。`),
                h('div', { className: 'zw-bar' },
                    h('input', {
                        className: 'zw-input', style: { flex: '1 1 120px' }, type: 'number', min: 0, max: 10000, step: '0.01',
                        'aria-label': '每日零花', placeholder: `跟世界默认（${info.worldDefault}）`,
                        value: ownText, onChange: (e) => setOwnText(e.target.value),
                    }),
                    h('button', { className: 'zw-btn primary', onClick: () => save(ownText === '' ? null : Number(ownText)), disabled: Boolean(busy) }, busy === 'set' ? '保存中…' : '保存'),
                    h('button', { className: 'zw-btn', onClick: () => save(null), disabled: Boolean(busy) || !own }, '改回默认')),
                h('div', { className: 'zw-bar' },
                    h('input', {
                        className: 'zw-input', style: { flex: '1 1 120px' }, type: 'number', min: 0.01, max: 10000, step: '0.01',
                        'aria-label': '一次性发放金额', placeholder: '一次性发放金额（元）',
                        value: grantText, onChange: (e) => setGrantText(e.target.value),
                    }),
                    h('button', { className: 'zw-btn', onClick: grant, disabled: Boolean(busy) }, busy === 'grant' ? '发放中…' : '一次性发放')),
                note ? h('p', { className: 'zw-meta', role: 'status' }, note) : null);
        }

        function WorldStateLine({ world, agent }) {
            const [state, setState] = React.useState(null);
            React.useEffect(() => {
                let alive = true;
                api('/agent-world', { world, agent }).then(
                    (json) => { if (alive) setState(json); },
                    () => { if (alive) setState(null); },
                );
                return () => { alive = false; };
            }, [world, agent]);
            if (!state || !state.place)
                return null;
            return h('div', { className: 'zw-card' },
                h('div', { className: 'zw-label' }, '世界'),
                h(Kv, { k: '位置', v: state.place.name }),
                h(Kv, { k: '行动值', v: state.turnOpen ? state.ap : '—' }),
                h(Kv, { k: '米 / 钱 / 邮票', v: `${state.rice ?? '—'} 袋 · ¥${state.money ?? '—'} · ${state.stamps ?? '—'} 张` }));
        }

        function WorldSection({ title, onBack, children }) {
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, title),
                    children));
        }

        /** 运行：世界的进程（网关 / 窗户 / commands），不属于世界内容 */
        function WorldRuntime({ world, worldData, onBack, onChanged, setError }) {
            const [services, setServices] = React.useState([]);
            const [loading, setLoading] = React.useState(true);
            const [busy, setBusy] = React.useState(false);
            const [note, setNote] = React.useState('');
            const [ops, setOps] = React.useState({ loading: true, recent: [], total: 0, faults: [], healthOk: null, trash: null, errors: [] });

            const load = React.useCallback(async () => {
                try {
                    const json = await api('/services', { world });
                    setServices(json.services || []);
                    setError('');
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setLoading(false);
                }
                // T51：死信与 /health.faults 各自容错，一个读不到不把服务卡拖红。
                const [rosterResult, healthResult] = await Promise.allSettled([api('/roster', { world }), api('/health')]);
                const errors = [];
                let recent = [];
                let total = 0;
                let faults = [];
                let healthOk = null;
                let trash = null;
                if (rosterResult.status === 'fulfilled') {
                    const view = (rosterResult.value && rosterResult.value.worlds && rosterResult.value.worlds[world]) || {};
                    recent = Array.isArray(view.deadLettersRecent) ? view.deadLettersRecent : [];
                    total = Number(view.deadLettersTotal) || 0;
                }
                else {
                    errors.push('死信读取失败：' + String((rosterResult.reason && rosterResult.reason.message) || rosterResult.reason));
                }
                if (healthResult.status === 'fulfilled') {
                    const health = healthResult.value || {};
                    faults = Array.isArray(health.faults) ? health.faults : [];
                    healthOk = typeof health.ok === 'boolean' ? health.ok : null;
                    trash = health.trash && typeof health.trash === 'object' ? health.trash : null;
                }
                else {
                    errors.push('健康检查读取失败：' + String((healthResult.reason && healthResult.reason.message) || healthResult.reason));
                }
                setOps({ loading: false, recent, total, faults, healthOk, trash, errors });
            }, [world, setError]);

            React.useEffect(() => { load(); }, [load]);

            const runWorld = async (action) => {
                if (busy) return;
                if (action === 'stop') {
                    const ok = await askConfirm({
                        title: '停止世界',
                        message: '会先停掉所有服务，再取消每个角色正在跑的回合。继续？',
                        confirmLabel: '停止',
                        danger: true,
                    });
                    if (!ok) return;
                }
                setBusy(true); setNote('');
                try {
                    const json = await post(action === 'stop' ? '/world-stop' : '/world-start', { world });
                    const failed = (json.services || []).filter((svc) => !svc.ok);
                    if (failed.length)
                        setNote(`${failed.length} 个服务没${action === 'stop' ? '停下来' : '起来'}：${failed.map((svc) => `${svc.name}（${svc.error || svc.status}）`).join('；')}`);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    await load();
                    onChanged();
                    setBusy(false);
                }
            };

            const serviceAction = async (svc, action) => {
                if (busy) return;
                setBusy(true); setNote('');
                try {
                    const json = await post(action === 'stop' ? '/service-stop' : '/service-start', { world, id: svc.id });
                    if (!json || !json.ok)
                        setNote(`${svc.name}${action === 'stop' ? '停止' : '启动'}失败：${(json && json.error) || 'unknown'}`);
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    await load();
                    setBusy(false);
                }
            };

            const live = worldData.state === 'running';
            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-row' },
                        h('div', { className: 'zw-label' }, '世界进程'),
                        live
                            ? h('button', { className: 'zw-btn danger', onClick: () => runWorld('stop'), disabled: busy }, busy ? '停止中…' : '停止世界')
                            : h('button', { className: 'zw-btn primary', onClick: () => runWorld('start'), disabled: busy }, busy ? '启动中…' : '开始世界')),
                    h('div', { className: 'zw-meta' }, '开始只起服务，不唤醒角色；唤醒在角色页，会真的发消息、花 token。'),
                    note ? h('p', { className: 'zw-error', role: 'alert' }, note) : null,
                    loading ? h('p', { className: 'zw-meta' }, '读取中…') : h(ServiceList, { services, busy, onAction: serviceAction })),
                h(RuntimeSessionHealth, { world }),
                h(RuntimeDeadLetters, { state: ops }),
                h(ImBridgeCard, { world }),
                h(OwnerInbox, { world }));
        }

        /** 设置：不属于世界的全局项（根目录、默认模型） */
        function WorldConfig({ world, config, models, onBack, onSaved, setError }) {
            const [root, setRoot] = React.useState((config && config.root) || '');
            const [browsing, setBrowsing] = React.useState(false);
            const [modelChoice, setModelChoice] = React.useState(config && config.model ? config.model.provider + '::' + config.model.model : '');
            const [savingRoot, setSavingRoot] = React.useState(false);
            const [savingModel, setSavingModel] = React.useState(false);
            const [schedule, setSchedule] = React.useState(null);
            const [timesText, setTimesText] = React.useState('08:00, 12:30, 19:00');
            const [scheduleOn, setScheduleOn] = React.useState(true);
            const [budgetText, setBudgetText] = React.useState('');
            // 城主小钟（T2.6）点谁。接口要求 agent 必填，所以这里必须选一个人。
            const [manualAgent, setManualAgent] = React.useState('');
            // 角色列表：城主小钟要选一个人。WorldConfig 拿不到 worldData，只能自己拉。
            const [agents, setAgents] = React.useState([]);
            React.useEffect(() => {
                if (!world) return undefined;
                let alive = true;
                api('/world', { world })
                    .then((json) => {
                        if (!alive) return;
                        setAgents(json.agents || []);
                        setPrimaryAgent(typeof json.primaryAgent === 'string' ? json.primaryAgent : '');
                    })
                    .catch(() => { /* 拉不到就只显示「还没有角色」 */ });
                return () => { alive = false; };
            }, [world]);
            /**
             * T16：经济参数从 4 个变 8 个（`economy` 段是唯一真相）。
             * 空的字符串表示「不填」，保存时会被跳过——这样「只改房租」不会把别的字段写成 0。
             */
            const [economy, setEconomy] = React.useState({
                ricePrice: '', stampPrice: '', allowance: '',
                rentPerDay: '', mealsPerTurn: '', ap: '', riceStock: '', stampStock: '',
            });
            const [economyPreview, setEconomyPreview] = React.useState('');
            const [shopStock, setShopStock] = React.useState({ rice: null, stamp: null });
            // T31：记忆六项
            const [memory, setMemory] = React.useState({ enabled: true, turns: '', windowHours: '', keepDays: '', scope: 'home', injectOn: ['session', 'cold'] });
            const [memoryNote, setMemoryNote] = React.useState('');
            // T32：观察者
            const [watch, setWatch] = React.useState(null);
            const [watchNote, setWatchNote] = React.useState('');
            const [clock, setClock] = React.useState(null);
            const [clockOn, setClockOn] = React.useState(true);
            const [clockTime, setClockTime] = React.useState('23:59');
            const [clockPrompt, setClockPrompt] = React.useState('');
            const [clockBusy, setClockBusy] = React.useState(false);
            const [clockNote, setClockNote] = React.useState('');
            const [tickBusy, setTickBusy] = React.useState(false);
            const [tickNote, setTickNote] = React.useState('');
            // T69：自动续接两个字段（GET/POST /session-health）
            const [sessionAuto, setSessionAuto] = React.useState(false);
            const [sessionLimit, setSessionLimit] = React.useState('2');
            const [sessionBusy, setSessionBusy] = React.useState(false);
            const [sessionNote, setSessionNote] = React.useState('');
            // T70：主人身份段（settings.owner）。名字/别名/关系/备注，启用后才进 system prompt。
            const [owner, setOwner] = React.useState({ enabled: false, name: '主人', aliases: '', relation: '', note: '' });
            const [ownerBusy, setOwnerBusy] = React.useState(false);
            const [ownerNote, setOwnerNote] = React.useState('');
            // C 系列：主动消息设置（GET/POST /proactive）。发消息不是回合；这里只配置频率。
            const [proactive, setProactive] = React.useState({ enabled: true, maxPerDay: '3', minIntervalMin: '60', quietHours: '23:00-07:00' });
            const [proactiveBusy, setProactiveBusy] = React.useState(false);
            const [proactiveNote, setProactiveNote] = React.useState('');
            // 主 agent（对外通讯唯一入口）：从 GET /world 读，POST /world 保存
            const [primaryAgent, setPrimaryAgent] = React.useState('');
            const [primaryBusy, setPrimaryBusy] = React.useState(false);
            const [primaryNote, setPrimaryNote] = React.useState('');

            const loadSchedule = React.useCallback(async () => {
                try {
                    const json = await api('/schedule');
                    setSchedule(json);
                    setTimesText((json.times || []).join(', '));
                    setScheduleOn(json.enabled !== false);
                    setBudgetText(json.dailyBudget === null || json.dailyBudget === undefined ? '' : String(json.dailyBudget));
                }
                catch (e) {
                    setTickNote(String(e.message || e));
                }
                try {
                    // T16：带 world——`/economy` 在全局 world 校验之前，自己挡一次空 world；
                    // 不带的话它会回 400，而这里只会静默 catch，看起来像「经济卡打不开」。
                    const json = await api('/economy', { world });
                    const str = (value) => (value === null || value === undefined ? '' : String(value));
                    // T16：8 个字段都是「生效值」，不是「文件里写了什么」——
                    // 老世界第一次打开这一页时，后端会顺手把扁平键摊平。
                    setEconomy({
                        ricePrice: str(json.ricePrice),
                        stampPrice: str(json.stampPrice),
                        allowance: str(json.allowance),
                        rentPerDay: str(json.rentPerDay),
                        mealsPerTurn: str(json.mealsPerTurn),
                        ap: str(json.ap),
                        riceStock: str(json.riceStock),
                        stampStock: str(json.stampStock),
                    });
                    setEconomyPreview(json.preview || '');
                    setShopStock({
                        rice: json.shops && json.shops.rice ? json.shops.rice.stock : null,
                        stamp: json.shops && json.shops.stamp ? json.shops.stamp.stock : null,
                    });
                }
                catch { /* 还没种下商店也正常 */ }
            }, [world]);
            React.useEffect(() => { loadSchedule(); }, [loadSchedule]);

            /** 钟：每天到点让每个角色写日记。和「节奏」是两件事，别混。 */
            const loadClock = React.useCallback(async () => {
                try {
                    const json = await api('/clock');
                    setClock(json);
                    setClockOn(json.enabled !== false);
                    setClockTime(json.time || '23:59');
                    setClockPrompt(json.prompt || '');
                }
                catch (e) {
                    setClockNote(String(e.message || e));
                }
            }, []);
            React.useEffect(() => { loadClock(); }, [loadClock]);

            const saveClock = async () => {
                if (clockBusy) return;
                setClockBusy(true); setClockNote('');
                try {
                    await post('/clock', { enabled: clockOn, time: clockTime.trim(), prompt: clockPrompt.trim() });
                    await loadClock();
                    setClockNote('已保存');
                }
                catch (e) {
                    setClockNote(String(e.message || e));
                }
                finally {
                    setClockBusy(false);
                }
            };

            const runClockNow = async () => {
                if (clockBusy) return;
                setClockBusy(true); setClockNote('');
                try {
                    const json = await post('/clock/run', {});
                    const list = json.results || [];
                    const ok = list.filter((item) => item.ok).length;
                    const failed = list.find((item) => !item.ok);
                    setClockNote(`${ok}/${list.length} 个角色记下了`
                        + (failed ? `（${failed.agent}: ${failed.error}）` : ''));
                    await loadClock();
                }
                catch (e) {
                    setClockNote(String(e.message || e));
                }
                finally {
                    setClockBusy(false);
                }
            };

            /**
             * T31：记忆设置（六项）。
             *
             * 返回的是**生效值**（含默认值），不是「文件里写了什么」——
             * 输入框该显示她真正在用的那个数。
             */
            const loadMemory = React.useCallback(async () => {
                try {
                    const json = await api('/settings/memory');
                    setMemory({
                        enabled: json.enabled !== false,
                        turns: json.turns === undefined ? '' : String(json.turns),
                        windowHours: json.windowHours === undefined ? '' : String(json.windowHours),
                        keepDays: json.keepDays === undefined ? '' : String(json.keepDays),
                        scope: json.scope === 'world' ? 'world' : 'home',
                        injectOn: Array.isArray(json.injectOn) ? json.injectOn : ['session', 'cold'],
                    });
                }
                catch (e) {
                    setMemoryNote(String(e.message || e));
                }
            }, []);
            React.useEffect(() => { loadMemory(); }, [loadMemory]);

            const loadSessionHealth = React.useCallback(async () => {
                try {
                    const json = await api('/session-health', { world });
                    setSessionAuto(json.autoReconnect === true);
                    setSessionLimit(String(json.reconnectLimit ?? 2));
                    if (json.owner && typeof json.owner === 'object') {
                        setOwner({
                            enabled: json.owner.enabled === true,
                            name: json.owner.name || '主人',
                            aliases: Array.isArray(json.owner.aliases) ? json.owner.aliases.join('、') : '',
                            relation: json.owner.relation || '',
                            note: json.owner.note || '',
                        });
                    }
                }
                catch (e) {
                    setSessionNote(String(e.message || e));
                }
            }, [world]);
            React.useEffect(() => { loadSessionHealth(); }, [loadSessionHealth]);

            const saveSessionHealth = async () => {
                if (sessionBusy) return;
                setSessionBusy(true); setSessionNote('');
                try {
                    const json = await post('/session-health', {
                        autoReconnect: sessionAuto, reconnectLimit: Number(sessionLimit),
                    });
                    setSessionAuto(json.autoReconnect === true);
                    setSessionLimit(String(json.reconnectLimit ?? 2));
                    setSessionNote('已保存');
                }
                catch (e) {
                    setSessionNote(String(e.message || e));
                }
                finally {
                    setSessionBusy(false);
                }
            };

            const saveOwner = async () => {
                if (ownerBusy) return;
                setOwnerBusy(true); setOwnerNote('');
                try {
                    const json = await post('/session-health', {
                        owner: {
                            enabled: owner.enabled === true,
                            name: owner.name,
                            aliases: String(owner.aliases || '').split(/[、,，\s]+/).map((s) => s.trim()).filter(Boolean),
                            relation: owner.relation,
                            note: owner.note,
                        },
                    });
                    if (json.owner) {
                        setOwner({
                            enabled: json.owner.enabled === true,
                            name: json.owner.name || '主人',
                            aliases: Array.isArray(json.owner.aliases) ? json.owner.aliases.join('、') : '',
                            relation: json.owner.relation || '',
                            note: json.owner.note || '',
                        });
                    }
                    setOwnerNote('已保存。下一次组装 system prompt 生效（已开始的请求不受影响）。');
                }
                catch (e) {
                    setOwnerNote(String(e.message || e));
                }
                finally {
                    setOwnerBusy(false);
                }
            };

            // C 系列：主动消息频率（GET /proactive 读；POST /proactive 存）。
            const proactiveFromJson = (p) => ({
                enabled: p ? p.enabled !== false : true,
                maxPerDay: String(p && p.maxPerDay !== undefined ? p.maxPerDay : 3),
                minIntervalMin: String(p && p.minIntervalMin !== undefined ? p.minIntervalMin : 60),
                quietHours: p && Array.isArray(p.quietHours) && p.quietHours.length === 2 ? `${p.quietHours[0]}-${p.quietHours[1]}` : '',
            });
            const loadProactive = React.useCallback(async () => {
                try {
                    const json = await api('/proactive');
                    setProactive(proactiveFromJson(json.proactive));
                }
                catch { /* 读不到就保留默认值 */ }
            }, []);
            React.useEffect(() => { loadProactive(); }, [loadProactive]);
            const saveProactive = async () => {
                if (proactiveBusy) return;
                setProactiveBusy(true); setProactiveNote('');
                try {
                    const quietText = String(proactive.quietHours || '').trim();
                    const json = await post('/proactive', {
                        enabled: proactive.enabled === true,
                        maxPerDay: Number(proactive.maxPerDay),
                        minIntervalMin: Number(proactive.minIntervalMin),
                        quietHours: quietText ? quietText : [],
                    });
                    setProactive(proactiveFromJson(json.proactive));
                    setProactiveNote('已保存');
                }
                catch (e) {
                    setProactiveNote(String(e.message || e));
                }
                finally { setProactiveBusy(false); }
            };

            const savePrimaryAgent = async () => {
                if (primaryBusy || !primaryAgent) return;
                setPrimaryBusy(true); setPrimaryNote('');
                try {
                    const json = await post('/world', { primaryAgent }, { world });
                    setPrimaryAgent(json.primaryAgent || primaryAgent);
                    setPrimaryNote(json.changed
                        ? `已保存为主 agent${json.imBridge && json.imBridge.moved && json.imBridge.moved.length ? `；${json.imBridge.moved.length} 条自动绑定已跟过去` : ''}`
                        : '没有变化');
                }
                catch (e) {
                    setPrimaryNote(String(e.message || e));
                }
                finally {
                    setPrimaryBusy(false);
                }
            };

            const saveMemory = async () => {
                setMemoryNote('');
                try {
                    await post('/settings/memory', {
                        enabled: memory.enabled,
                        turns: Number(memory.turns),
                        windowHours: Number(memory.windowHours),
                        keepDays: Number(memory.keepDays),
                        scope: memory.scope,
                        injectOn: memory.injectOn,
                    });
                    await loadMemory();
                    setMemoryNote('已保存（下一次注入生效；已经贴过的记忆块不会撤回）');
                }
                catch (e) {
                    setMemoryNote(String(e.message || e));
                }
            };

            /** T32：观察者。第一次点建会话，之后复用；叫醒一次会花钱。 */
            const loadWatch = React.useCallback(async () => {
                try {
                    setWatch(await api('/watch'));
                }
                catch {
                    setWatch(null);
                }
            }, []);
            React.useEffect(() => { loadWatch(); }, [loadWatch]);

            const createWatch = async () => {
                setWatchNote('');
                try {
                    const json = await post('/watch', {});
                    setWatchNote(json.created ? '观察者会话已建好' : '已经有观察者了，直接复用');
                    await loadWatch();
                }
                catch (e) {
                    setWatchNote(String(e.message || e));
                }
            };

            const wakeWatch = async () => {
                setWatchNote('叫醒中…（它会看一眼今天）');
                try {
                    await post('/watch/wake', {});
                    setWatchNote('已叫醒。花费单独记在 data/watch-spend.json，不进她的账。');
                    await loadWatch();
                }
                catch (e) {
                    setWatchNote(String(e.message || e));
                }
            };

            const saveSchedule = async () => {
                if (tickBusy) return;
                const times = timesText.split(/[,，\s]+/).filter(Boolean);
                if (!times.length) {
                    setTickNote('至少填一个时间');
                    return;
                }
                setTickBusy(true); setTickNote('');
                try {
                    await post('/schedule', { enabled: scheduleOn, times, dailyBudget: budgetText === '' ? null : Number(budgetText) });
                    const eco = {};
                    for (const [key, value] of Object.entries(economy)) {
                        if (String(value).trim() !== '')
                            eco[key] = Number(value);
                    }
                    // world 放 body：`post()` 不带查询串（见 `/economy` POST 的注释）
                    await post('/economy', { ...eco, world });
                    await loadSchedule();
                    setTickNote('已保存');
                }
                catch (e) {
                    setTickNote(String(e.message || e));
                }
                finally {
                    setTickBusy(false);
                }
            };

            const runRoundNow = async (agentId) => {                if (tickBusy) return;
                setTickBusy(true); setTickNote('');
                try {
                    // 城主小钟（T2.6）：单人、限量、不结算。不选人就不发请求——
                    // 接口要求 agent 必填，乱猜一个人比报错更糟。
                    if (!agentId) {
                        setTickNote('先选一个角色，再点「立刻跑一轮」');
                        return;
                    }
                    const json = await post('/schedule/run', { agent: agentId });
                    const list = json.results || [];
                    const acted = list.filter((item) => item.ok).length;
                    const failed = list.find((item) => !item.ok);
                    if (failed && failed.error === 'MANUAL_QUOTA') {
                        setTickNote(`今天的小钟已经用完了（${failed.used}/${failed.quota}）`);
                    }
                    else {
                        setTickNote(`跑了一轮：${acted}/${list.length} 个角色动了`
                            + (failed ? `（${failed.agent || ''}: ${failed.error}）` : ''));
                    }
                    await loadSchedule();
                }
                catch (e) {
                    setTickNote(String(e.message || e));
                }
                finally {
                    setTickBusy(false);
                }
            };

            const saveRoot = async () => {
                if (!root.trim() || savingRoot) return;
                setSavingRoot(true);
                try {
                    await post('/config', { root: root.trim() });
                    await onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setSavingRoot(false);
                }
            };

            const saveModel = async () => {
                const [provider, model] = modelChoice.split('::');
                if (!provider || !model || savingModel) return;
                setSavingModel(true);
                try {
                    await post('/config/model', { provider, model });
                    await onSaved();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setSavingModel(false);
                }
            };

            return h('div', { className: 'zw-pane' },
                h('div', { className: 'zw-bar' }, h('button', { className: 'zw-btn', onClick: onBack }, '← 总览')),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '主 agent · 对外通讯唯一入口'),
                    h('div', { className: 'zw-meta' }, '飞书、QQ、城主来信只允许主 agent 回信。改这里会把 IM 桥的 autoBind 与自动绑定一起改指新主 agent；手工绑定不动。'),
                    h('div', { className: 'zw-bar' },
                        h('select', {
                            className: 'zw-input', style: { flex: '1 1 200px' }, 'aria-label': '主 agent',
                            value: primaryAgent, onChange: (e) => setPrimaryAgent(e.target.value),
                        },
                            h('option', { value: '' }, '未指定（外部通讯全部关闭）'),
                            agents.map((item) => h('option', { key: item.id, value: item.id }, `${item.name}（${item.id}）`))),
                        h('button', { className: 'zw-btn primary', onClick: savePrimaryAgent, disabled: primaryBusy || !primaryAgent }, primaryBusy ? '保存中…' : '保存')),
                    primaryAgent ? null : h('p', { className: 'zw-error', role: 'alert' }, '还没有指定主 agent：外部入口会拒绝，直到在这里选定一个。'),
                    primaryNote ? h('p', { className: 'zw-meta', role: 'status' }, primaryNote) : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '世界根目录'),
                    h('div', { className: 'zw-meta' }, '所有世界都放在这个目录下；换目录不会迁移旧数据。'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: 1 }, value: root, 'aria-label': '世界根目录', onChange: (e) => setRoot(e.target.value) }),
                        h('button', { className: 'zw-btn', onClick: () => setBrowsing(true) }, '浏览…'),
                        h('button', { className: 'zw-btn', onClick: saveRoot, disabled: savingRoot || !root.trim() }, savingRoot ? '保存中…' : '保存'))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '默认模型'),
                    h('div', { className: 'zw-meta' }, '新建角色、没设模型时用它；角色自己的设置优先。'),
                    h('div', { className: 'zw-bar' },
                        h('select', { className: 'zw-input', style: { flex: '1 1 200px' }, 'aria-label': '默认模型', value: modelChoice, onChange: (e) => setModelChoice(e.target.value) },
                            h('option', { value: '' }, '跟随部署默认'),
                            models.map((m) => h('option', { key: m.provider + '::' + m.model, value: m.provider + '::' + m.model }, `${m.provider} / ${m.name || m.model}`))),
                        h('button', { className: 'zw-btn', onClick: saveModel, disabled: savingModel || !modelChoice }, savingModel ? '保存中…' : '保存'))),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '节奏'),
                    h('div', { className: 'zw-meta' }, '每天到点，按角色 id 顺序各跑一个回合（串行）。每个回合 10 行动值，用完就结束。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: scheduleOn, onChange: (e) => setScheduleOn(e.target.checked) }),
                            '开启'),
                        h('input', {
                            className: 'zw-input', style: { flex: 1 }, placeholder: '08:00, 12:30, 19:00',
                            'aria-label': '回合时间', value: timesText,
                            onChange: (e) => setTimesText(e.target.value),
                        }),
                        h('input', {
                            className: 'zw-input', style: { flex: '0 0 150px' }, placeholder: '每日额度（元）',
                            'aria-label': '每日额度', value: budgetText,
                            onChange: (e) => setBudgetText(e.target.value),
                        }),
                        h('button', { className: 'zw-btn', onClick: saveSchedule, disabled: tickBusy }, tickBusy ? '保存中…' : '保存'),
                        h('select', {
                            className: 'zw-input', style: { flex: '0 0 130px' },
                            'aria-label': '城主小钟对象', value: manualAgent,
                            onChange: (e) => setManualAgent(e.target.value),
                        },
                            h('option', { value: '' }, agents.length ? '选一个角色…' : '还没有角色'),
                            ...agents.map((item) => h('option', { key: item.id, value: item.id }, item.name || item.id))),
                        h('button', {
                            className: 'zw-btn',
                            onClick: () => runRoundNow(manualAgent),
                            disabled: tickBusy || !manualAgent,
                        }, '立刻跑一轮')),
                    h('div', { className: 'zw-label', style: { marginTop: 6 } }, '商店与经济'),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '米价', 'aria-label': '米价', value: economy.ricePrice, onChange: (e) => setEconomy({ ...economy, ricePrice: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '邮票价', 'aria-label': '邮票价', value: economy.stampPrice, onChange: (e) => setEconomy({ ...economy, stampPrice: e.target.value }) }),
                            h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '世界默认零花', 'aria-label': '世界默认零花', value: economy.allowance, onChange: (e) => setEconomy({ ...economy, allowance: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '房租/天', 'aria-label': '房租', value: economy.rentPerDay, onChange: (e) => setEconomy({ ...economy, rentPerDay: e.target.value }) })),
                    h('div', { className: 'zw-bar' },
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '每回合吃几袋', 'aria-label': '每回合吃几袋', value: economy.mealsPerTurn, onChange: (e) => setEconomy({ ...economy, mealsPerTurn: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '每回合行动值', 'aria-label': '每回合行动值', value: economy.ap, onChange: (e) => setEconomy({ ...economy, ap: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '米补货上限', 'aria-label': '米补货上限', value: economy.riceStock, onChange: (e) => setEconomy({ ...economy, riceStock: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '1 1 100px' }, placeholder: '邮票补货上限', 'aria-label': '邮票补货上限', value: economy.stampStock, onChange: (e) => setEconomy({ ...economy, stampStock: e.target.value }) })),
                        h('div', { className: 'zw-meta' }, '「世界默认零花」给未单独设置的角色用；按人设置和一次性发放去角色页「概览 → 零花」。'),
                        // T16：一行预览。算错了主人会照着错的数配经济，所以这行由后端算（同一张表）。
                    economyPreview ? h('p', { className: 'zw-meta', role: 'status' }, economyPreview) : null,
                    h('p', { className: 'zw-meta' },
                        '货架上现在：米 ',
                        shopStock.rice === null ? '—' : String(shopStock.rice),
                        ' 袋 · 邮票 ',
                        shopStock.stamp === null ? '—' : String(shopStock.stamp),
                        ' 张（每天 00:05 补到上限；「每回合吃几袋」改了下一拍就生效）'),
                    schedule
                        ? h('div', { className: 'zw-meta' },
                            schedule.times.map((time) => `${time} ${(schedule.runs && schedule.runs[time] ? schedule.runs[time].length : 0)} 人`).join(' · '),
                            ` · 今日约 ¥${Number(schedule.spend || 0).toFixed(2)}`,
                            schedule.dailyBudget ? ` / ¥${schedule.dailyBudget}` : ' · 不限额',
                            schedule.nextRunAt ? ` · 下次 ${fmt(schedule.nextRunAt)}` : '')
                        : null,
                    tickNote ? h('p', { className: 'zw-meta', role: 'status' }, tickNote) : null),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '钟'),
                    h('div', { className: 'zw-meta' }, '每天到点，让每个角色把当天记进日记（只记事实、写完就停）。和上面的「节奏」不是一回事：节奏跑回合，钟写日记。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: clockOn, onChange: (e) => setClockOn(e.target.checked) }),
                            '开启'),
                        h('input', {
                            className: 'zw-input', style: { flex: '0 0 110px' }, placeholder: '23:59',
                            'aria-label': '钟的时间', value: clockTime,
                            onChange: (e) => setClockTime(e.target.value),
                        }),
                        h('button', { className: 'zw-btn', onClick: saveClock, disabled: clockBusy }, clockBusy ? '保存中…' : '保存'),
                        h('button', { className: 'zw-btn', onClick: runClockNow, disabled: clockBusy }, '立刻跑一次')),
                    h('input', {
                        className: 'zw-input', style: { marginTop: 6 }, placeholder: '让她记什么（留空用默认）',
                        'aria-label': '钟的提示词', value: clockPrompt,
                        onChange: (e) => setClockPrompt(e.target.value),
                    }),
                    clock
                        ? h('div', { className: 'zw-meta' },
                            clock.enabled === false ? '已关闭' : `每天 ${clock.time}`,
                            clock.today ? ` · 今天 ${clock.today} 已花约 ¥${Number(clock.spend || 0).toFixed(2)}` : '',
                            clock.dailyBudget ? ` / ¥${clock.dailyBudget}` : ' · 不限额',
                            clock.lastClockDay ? ` · 上次记 ${clock.lastClockDay}` : '',
                            clock.nextRunAt ? ` · 下次 ${fmt(clock.nextRunAt)}` : '',
                            clock.unpricedModels && clock.unpricedModels.length
                                ? ` · 价目表里没有：${clock.unpricedModels.join('、')}（暂按 flash 记账）`
                                : '',
                            // T2.7：token 用量与上限。超了行动钟会停，只剩日结钟。
                            clock.tokens
                                ? ` · token ${fmtTokens(clock.tokens.used)}`
                                    + (clock.tokens.worldLimit ? ` / ${fmtTokens(clock.tokens.worldLimit)}` : '')
                                    + (clock.tokens.over ? '（已超，行动钟停）' : '')
                                : '')
                        : null,
                    clockNote ? h('p', { className: 'zw-meta', role: 'status' }, clockNote) : null),
                // ---------- T69：会话自动续接 ----------
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '会话续接'),
                    h('div', { className: 'zw-meta' }, '会话解析不出来（DSH 重启后 agent 不在了）时，是否自动重连。默认关：意外花钱比中断更难受。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: sessionAuto, onChange: (e) => setSessionAuto(e.target.checked) }),
                            '自动续接'),
                        h('input', {
                            className: 'zw-input', style: { flex: '0 0 120px' }, type: 'number', min: 0, max: 50,
                            'aria-label': '每天最多自动续接次数', value: sessionLimit,
                            onChange: (e) => setSessionLimit(e.target.value),
                        }),
                        h('span', { className: 'zw-meta' }, '次/天'),
                        h('button', { className: 'zw-btn', onClick: saveSessionHealth, disabled: sessionBusy }, sessionBusy ? '保存中…' : '保存')),
                    h('div', { className: 'zw-meta' }, '工作区不匹配不会自动续（否则两个角色会共用上下文）；运行页的「会话健康」卡可以看每个角色当前状态。'),
                    sessionNote ? h('p', { className: 'zw-meta', role: 'status' }, sessionNote) : null),
                // ---------- C 系列：主动消息（主 agent 给主人发消息，不是回合） ----------
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '主动消息（给主人发消息）'),
                    h('div', { className: 'zw-meta' }, '主 agent 可以在回合里用 tell_owner 主动给主人发消息（QQ / 控制台「主人信箱」）。发消息不花行动值、不算回合；这里只配频率上限。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: proactive.enabled === true, onChange: (e) => setProactive({ ...proactive, enabled: e.target.checked }) }),
                            '启用'),
                        h('input', { className: 'zw-input', style: { flex: '0 0 90px' }, type: 'number', min: 0, max: 20, 'aria-label': '每天最多主动消息条数', value: proactive.maxPerDay, onChange: (e) => setProactive({ ...proactive, maxPerDay: e.target.value }) }),
                        h('span', { className: 'zw-meta' }, '条/天'),
                        h('input', { className: 'zw-input', style: { flex: '0 0 90px' }, type: 'number', min: 0, max: 1440, 'aria-label': '最小间隔分钟', value: proactive.minIntervalMin, onChange: (e) => setProactive({ ...proactive, minIntervalMin: e.target.value }) }),
                        h('span', { className: 'zw-meta' }, '分钟间隔'),
                        h('input', { className: 'zw-input', style: { flex: '0 0 160px' }, 'aria-label': '静默时段（北京时间）', placeholder: '23:00-07:00（留空=不静默）', value: proactive.quietHours, onChange: (e) => setProactive({ ...proactive, quietHours: e.target.value }) }),
                        h('button', { className: 'zw-btn', onClick: saveProactive, disabled: proactiveBusy }, proactiveBusy ? '保存中…' : '保存')),
                    h('div', { className: 'zw-meta' }, '静默时段按北京时间（例如 23:00-07:00）；留空 = 不静默。'),
                    proactiveNote ? h('p', { className: 'zw-meta', role: 'status' }, proactiveNote) : null),
                // ---------- T70：主人身份 ----------
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '主人身份'),
                    h('div', { className: 'zw-meta' }, '写进 system prompt 的固定一段：居民怎么称呼你、你和她是什么关系。不启用就不出现；提示词按前缀缓存，同一段内容越稳定越省。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: owner.enabled === true, onChange: (e) => setOwner({ ...owner, enabled: e.target.checked }) }),
                            '启用主人身份段'),
                        h('button', { className: 'zw-btn', onClick: saveOwner, disabled: ownerBusy }, ownerBusy ? '保存中…' : '保存')),
                    h('div', { className: 'zw-bar' },
                        h('input', {
                            className: 'zw-input', style: { flex: '1 1 120px' }, placeholder: '称呼（默认：主人）', 'aria-label': '主人称呼',
                            value: owner.name, onChange: (e) => setOwner({ ...owner, name: e.target.value }),
                        }),
                        h('input', {
                            className: 'zw-input', style: { flex: '1 1 160px' }, placeholder: '别名，用顿号或逗号分隔', 'aria-label': '主人别名',
                            value: owner.aliases, onChange: (e) => setOwner({ ...owner, aliases: e.target.value }),
                        })),
                    h('div', { className: 'zw-bar' },
                        h('input', {
                            className: 'zw-input', style: { flex: '1 1 100%' }, placeholder: '关系（一句话，例如：你是她在这个世界之外唯一能说上话的人）', 'aria-label': '主人关系',
                            value: owner.relation, onChange: (e) => setOwner({ ...owner, relation: e.target.value }),
                        })),
                    h('div', { className: 'zw-bar' },
                        h('input', {
                            className: 'zw-input', style: { flex: '1 1 100%' }, placeholder: '备注（可选，一小段）', 'aria-label': '主人备注',
                            value: owner.note, onChange: (e) => setOwner({ ...owner, note: e.target.value }),
                        })),
                    ownerNote ? h('p', { className: 'zw-meta', role: 'status' }, ownerNote) : null),
                // ---------- T31：记忆 ----------
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '记忆'),
                    h('div', { className: 'zw-meta' }, '跨会话失忆怎么补：新会话 / 久别重逢 / 压缩之后，先把「我们之前说过的」贴到唤醒消息最前面。只收对话，不收行动钟提示词。'),
                    h('div', { className: 'zw-bar' },
                        h('label', { className: 'zw-meta', style: { display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' } },
                            h('input', {
                                type: 'checkbox', checked: memory.enabled,
                                onChange: (e) => setMemory({ ...memory, enabled: e.target.checked }),
                            }),
                            '开启'),
                        h('input', { className: 'zw-input', style: { flex: '0 0 110px' }, placeholder: '轮数', 'aria-label': '记忆轮数', value: memory.turns, onChange: (e) => setMemory({ ...memory, turns: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '0 0 110px' }, placeholder: '窗口(小时)', 'aria-label': '记忆窗口小时', value: memory.windowHours, onChange: (e) => setMemory({ ...memory, windowHours: e.target.value }) }),
                        h('input', { className: 'zw-input', style: { flex: '0 0 110px' }, placeholder: '保留(天)', 'aria-label': '抄本保留天数', value: memory.keepDays, onChange: (e) => setMemory({ ...memory, keepDays: e.target.value }) }),
                        h('select', {
                            className: 'zw-input', style: { flex: '0 0 110px' }, 'aria-label': '记忆范围',
                            value: memory.scope, onChange: (e) => setMemory({ ...memory, scope: e.target.value }),
                        },
                            h('option', { value: 'home' }, '只看自己家'),
                            h('option', { value: 'world' }, '看整个世界')),
                        h('button', { className: 'zw-btn', onClick: saveMemory }, '保存')),
                    h('div', { className: 'zw-bar' },
                        ['session', 'cold', 'compaction'].map((key) => h('label', {
                            key, className: 'zw-meta',
                            style: { display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' },
                        },
                            h('input', {
                                type: 'checkbox',
                                checked: memory.injectOn.includes(key),
                                onChange: (e) => setMemory({
                                    ...memory,
                                    injectOn: e.target.checked
                                        ? [...memory.injectOn, key]
                                        : memory.injectOn.filter((item) => item !== key),
                                }),
                            }),
                            key === 'session' ? '新会话' : key === 'cold' ? '久别重逢' : '压缩之后'))),
                    memoryNote ? h('p', { className: 'zw-meta', role: 'status' }, memoryNote) : null),
                // ---------- T32：观察者 ----------
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '观察者'),
                    h('div', { className: 'zw-meta' }, '一个只读的会话：看世界概览、读居民愿意公开的日记与说说，每晚 00:10 把前一天写成编年史。它不进角色列表、不被钟唤醒、花费单独记账。'),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: createWatch }, watch && watch.exists ? '已有观察者（复用）' : '建观察者'),
                        h('button', { className: 'zw-btn', onClick: wakeWatch, disabled: !(watch && watch.exists) }, '叫醒一次（会花钱）')),
                    watch
                        ? h('div', { className: 'zw-meta' },
                            watch.exists ? '已建' : '还没建',
                            watch.sessionId ? ` · ${String(watch.sessionId).slice(0, 18)}…` : '',
                            watch.spend
                                ? ` · 今天 ${watch.spend.calls || 0} 次调用，约 ¥${Number(watch.spend.yuan || 0).toFixed(4)}`
                                : ' · 今天还没花过钱',
                            watch.chronicleDays ? ` · 编年史 ${watch.chronicleDays} 天` : '')
                        : null,
                    watchNote ? h('p', { className: 'zw-meta', role: 'status' }, watchNote) : null),
                browsing
                    ? h(DirBrowser, { onPick: (p) => { setRoot(p); setBrowsing(false); }, onClose: () => setBrowsing(false) })
                    : null);
        }

        /**
         * THE WORLD 控制台：全宽主列整页，把原来散在设置里的东西全收进来。
         *
         * 为什么整页而不是塞回设置面板：设置面板是阅读宽度，长文编辑、大相册、
         * 多栏对比都嫌挤；而且每次用都要先进设置、再点标签，多一步。这里走官方
         * `main` 插槽（Plugins 页、任务页都是这么做的），仍是 DSH 同源页面、
         * 同一套 `dsh-auth-*` cookie 鉴权、同一套主题 token，没有新增鉴权面。
         *
         * 设置里的「THE WORLD」只剩一张跳转卡（Page）：同源、同 bundle，
         * 不再维护第二份实现。
         */
        const WORLD_SCREENS = [
            ['home', '首页'],
            ['overview', '世界'],
            ['roles', '角色'],
            ['runtime', '运行'],
            ['config', '设置'],
        ];
        /** 角色页标签：概览管会话与模型，后六个是她的内容。 */
        const AGENT_TABS = [
            ['overview', '概览'],
            ['who', '她是谁'],
            ['prompt', '提示词'],
            ['diary', '记录'],
            ['album', '相册'],
            ['posts', '说说'],
            ['files', '笔记'],
        ];

        function Studio({ onLeave }) {
            const [config, setConfig] = React.useState(null);
            const [worlds, setWorlds] = React.useState([]);
            const [world, setWorld] = React.useState('');
            const [worldData, setWorldData] = React.useState(null);
            const [agent, setAgent] = React.useState('');
            const [agentData, setAgentData] = React.useState(null);
            const [models, setModels] = React.useState([]);
            const [tab, setTab] = React.useState('overview');
            const [screen, setScreen] = React.useState('home');
            const [error, setError] = React.useState('');
            const [notice, setNotice] = React.useState('');
            const [loading, setLoading] = React.useState(true);
            const [waking, setWaking] = React.useState(false);
            const [wakeBusy, setWakeBusy] = React.useState(false);
            const [openFile, setOpenFile] = React.useState(null);
            const [ask, setAsk] = React.useState(null);
            const worldRef = React.useRef('');
            const agentRef = React.useRef('');
            const targetRef = React.useRef(studioTarget.get());

            React.useEffect(() => { worldRef.current = world; }, [world]);
            React.useEffect(() => { agentRef.current = agent; }, [agent]);
            // 设置页和主列可能同时挂着（主列切到控制台、设置面板还开着），
            // 谁后挂谁接管确认框；卸载时只还自己那一份，不能把对方的清掉。
            React.useEffect(() => {
                const mine = (options) => new Promise((resolve) => setAsk({ ...options, resolve }));
                confirmHost = mine;
                return () => { if (confirmHost === mine) confirmHost = null; };
            }, []);

            const loadAgent = React.useCallback(async (targetWorld, targetAgent) => {
                setError('');
                try {
                    setAgentData(await api('/agent', { world: targetWorld, agent: targetAgent }));
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            }, []);

            const loadAll = React.useCallback(async (prefer) => {
                setError('');
                try {
                    const cfg = await api('/config');
                    setConfig(cfg);
                    api('/models').then((m) => setModels(m.models || []), () => {});
                    if (!cfg.configured) {
                        setLoading(false);
                        return;
                    }
                    const json = await api('/worlds');
                    const list = json.worlds || [];
                    setWorlds(list);
                    const wanted = prefer && prefer.world;
                    const target = list.find((w) => w.id === (wanted || worldRef.current)) || list[0];
                    if (!target) {
                        setWorld(''); setWorldData(null); setLoading(false);
                        return;
                    }
                    const data = await api('/world', { world: target.id });
                    setWorld(target.id);
                    setWorldData(data);
                    const agents = data.agents || [];
                    const wantedAgent = (prefer && prefer.agent) || agentRef.current;
                    const picked = agents.find((a) => a.id === wantedAgent);
                    if (prefer && prefer.tab) setTab(prefer.tab);
                    if (prefer && prefer.screen) setScreen(prefer.screen);
                    // 只有明确要求（从设置页跳过来）才自动选中角色；
                    // 平时打开控制台落在世界总览，不替用户选人。
                    if (picked && ((prefer && prefer.agent) || agentRef.current)) {
                        setAgent(picked.id);
                        await loadAgent(target.id, picked.id);
                    }
                    else {
                        setAgent(''); setAgentData(null);
                    }
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setLoading(false);
                }
            }, [loadAgent]);

            React.useEffect(() => { loadAll(targetRef.current); }, [loadAll]);

            // IM 中转桥「跟随当前世界」：一打开控制台、或切换世界后，静默检查一次；
            // 桥已装好且目标不是当前世界（没配 / autoBind 是旧世界 / auto:true 的绑定还指着旧目标）
            // 就自动 POST /im-bridge {action:'auto', world}。失败不打扰（比如还没建机器人、没 primaryAgent）。
            const imAutoWorld = React.useRef('');
            React.useEffect(() => {
                if (!world || !worldData || imAutoWorld.current === world)
                    return undefined;
                imAutoWorld.current = world;
                let alive = true;
                (async () => {
                    try {
                        const st = await api('/im-bridge', { world });
                        if (!alive || !st || !st.available) return;
                        const target = st.target || {};
                        if (!target.valid) return;
                        const cur = st.autoBind || null;
                        const sameTarget = Boolean(cur && cur.world === world && cur.agent === target.primaryAgent);
                        const needMove = (st.bindings || []).some((b) => b.auto === true && (b.world !== world || b.agent !== target.primaryAgent));
                        if (!st.enabled || !sameTarget || needMove)
                            await post('/im-bridge', { action: 'auto', world });
                    }
                    catch { /* 自动配置静默失败：用户还可以在「运行」页点按钮 */ }
                })();
                return () => { alive = false; };
            }, [world, worldData]);

            // 设置页的跳转卡写模块级目标，这里跟着走；主列已挂载时不重新挂载。
            React.useEffect(() => studioTarget.subscribe((next) => {
                const current = { world: worldRef.current, agent: agentRef.current };
                if (next.tab) setTab(next.tab);
                if (next.screen) setScreen(next.screen);
                if ((next.world && next.world !== current.world)
                    || (next.agent && next.agent !== current.agent)) {
                    setOpenFile(null);
                    loadAll({
                        world: next.world || current.world,
                        agent: next.agent || current.agent,
                        tab: next.tab,
                        screen: next.screen,
                    });
                }
            }), [loadAll]);

            const refreshAgent = React.useCallback(async (patch) => {
                if (!agentRef.current) return;
                try {
                    const data = await api('/agent', { world: worldRef.current, agent: agentRef.current });
                    setAgentData(patch ? { ...data, ...patch } : data);
                }
                catch (e) {
                    setNotice(String(e.message || e));
                }
            }, []);

            const refreshStatus = React.useCallback(async () => {
                if (!agentRef.current) return;
                try {
                    const status = await api('/agent-status', { world: worldRef.current, agent: agentRef.current });
                    setAgentData((prev) => (prev ? { ...prev, session: status.session, meta: { ...prev.meta, ...(status.meta || {}) } } : prev));
                }
                catch { /* 轮询失败不打扰用户 */ }
            }, []);

            React.useEffect(() => {
                if (!agent) return undefined;
                const timer = setInterval(() => { refreshStatus(); }, 4000);
                return () => clearInterval(timer);
            }, [agent, world, refreshStatus]);

            const reloadWorld = async () => {
                try { setWorldData(await api('/world', { world: worldRef.current })); }
                catch (e) { setError(String(e.message || e)); }
            };

            const openWorld = async (id) => {
                const prevWorld = worldRef.current;
                const prevData = worldData;
                setAgent(''); setAgentData(null); setTab('overview'); setScreen('home'); setNotice(''); setError('');
                try {
                    const data = await api('/world', { world: id });
                    setWorld(id);
                    setWorldData(data);
                }
                catch (e) {
                    setWorld(prevWorld);
                    setWorldData(prevData);
                    setError(String(e.message || e));
                }
            };

            const openAgent = async (id) => {
                setAgent(id); setAgentData(null); setTab('overview'); setNotice(''); setError('');
                await loadAgent(worldRef.current, id);
            };

            const leaveAgent = () => {
                setAgent(''); setAgentData(null); setTab('overview'); setScreen('home'); setError(''); setNotice('');
            };

            const wake = async () => {
                if (!agent || waking) return;
                setWaking(true); setNotice('');
                try {
                    const valid = Boolean(agentData && agentData.session && agentData.session.valid);
                    const json = valid
                        ? await post('/agent-wake', { world, agent })
                        : await post('/agent-session', { world, agent });
                    await refreshAgent();
                    if (!json.woke)
                        setNotice('唤醒没有产生事件：' + (json.error || 'unknown'));
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    setWaking(false);
                }
            };

            const stop = async () => {
                const ok = await askConfirm({
                    title: '停止角色',
                    message: `取消 ${agent} 当前正在跑的回合？`,
                    confirmLabel: '停止',
                    danger: true,
                });
                if (!ok) return;
                try {
                    await post('/agent-stop', { world, agent });
                    await refreshAgent();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            const wakeAll = async () => {
                if (wakeBusy) return;
                const ok = await askConfirm({
                    title: '唤醒全部',
                    message: '会给每个角色发一条消息，产生模型请求（花 token）。继续？',
                    confirmLabel: '唤醒',
                });
                if (!ok) return;
                setWakeBusy(true); setNotice('');
                try {
                    const json = await post('/world-start', { world, wake: true });
                    const failed = (json.services || []).filter((svc) => !svc.ok);
                    const woken = (json.results || []).reduce((sum, item) => sum + (item.woke || 0), 0);
                    if (failed.length)
                        setNotice(`${failed.length} 个服务没起来：${failed.map((svc) => `${svc.name}（${svc.error || svc.status}）`).join('；')}`);
                    else if (woken === 0)
                        setNotice('这次没有唤醒任何会话（看服务端日志）');
                }
                catch (e) {
                    setError(String(e.message || e));
                }
                finally {
                    await reloadWorld();
                    setWakeBusy(false);
                }
            };

            const deleteAgent = async (id) => {
                const ok = await askConfirm({
                    title: '删除角色',
                    message: `删除「${id}」？家目录会移到 trash（可恢复），token 会删掉，DSH 会话不动。`,
                    confirmLabel: '删除',
                    danger: true,
                });
                if (!ok) return;
                try {
                    await api('/agent', { world, agent: id, confirm: id }, { method: 'DELETE' });
                    leaveAgent();
                    await reloadWorld();
                }
                catch (e) {
                    setError(String(e.message || e));
                }
            };

            const confirmEl = ask
                ? h(Modal, { title: ask.title || '确认', onClose: () => { ask.resolve(false); setAsk(null); } },
                    h('div', { className: 'zw-modal-body', style: { padding: 16 } },
                        h('p', { style: { margin: 0 } }, ask.message)),
                    h('div', { className: 'zw-bar', style: { padding: '12px 16px', borderTop: '1px solid var(--line)' } },
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: () => { ask.resolve(false); setAsk(null); } }, '取消'),
                        h('button', {
                            className: ask.danger ? 'zw-btn danger' : 'zw-btn primary',
                            onClick: () => { ask.resolve(true); setAsk(null); },
                        }, ask.confirmLabel || '确定')))
                : null;

            // 主列页不归任何滚动容器管，自己滚；窗口 chrome 的净空也自己留。
            const page = (...children) => h('div', { className: 'zw-studio-scroll' },
                h('div', { className: 'zw zw-wide' }, h('style', null, CSS), ...children));

            if (loading) return page(h('p', { className: 'zw-meta' }, '读取中…'));

            if (!config || !config.configured) {
                return page(h(Setup, { onDone: () => { setLoading(true); loadAll(); } }));
            }

            if (screen === 'root') {
                return page(h(Setup, {
                    onCancel: () => setScreen('config'),
                    onDone: async () => {
                        setScreen('config');
                        setAgent(''); setAgentData(null);
                        setLoading(true);
                        await loadAll();
                    },
                }));
            }

            if (screen === 'new-world') {
                return page(h(CreateWorld, {
                    onCancel: () => setScreen('overview'),
                    onDone: async (createdId) => { setScreen('overview'); setLoading(true); await loadAll(createdId); },
                }));
            }

            if (error && !worldData) {
                return page(h('p', { className: 'zw-error', role: 'alert' }, '出错了：' + error),
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: () => { setError(''); setLoading(true); loadAll(targetRef.current); } }, '重试'),
                        h('button', { className: 'zw-btn', onClick: () => { setError(''); setScreen('root'); } }, '改根目录')));
            }

            if (!worldData) {
                return page(h(CreateWorld, { onDone: async (createdId) => { setLoading(true); await loadAll(createdId); } }));
            }

            const agentMeta = (worldData.agents || []).find((a) => a.id === agent);
            const accent = (agentMeta && agentMeta.color) || '#c49a52';
            const session = agentData && agentData.session;

            const worldContent = () => {
                if (screen === 'home') {
                    return h(WorldHome, { world, worldData, onScreen: setScreen });
                }
                if (screen === 'new-agent') {
                    return h(NewAgent, {
                        world, models,
                        onCancel: () => setScreen('roles'),
                        onCreated: reloadWorld,
                    });
                }
                if (screen === 'roles') {
                    return h(RoleList, {
                        world, worldData, models,
                        busy: wakeBusy,
                        onAgent: openAgent,
                        onBack: () => setScreen('overview'),
                        onRefresh: reloadWorld,
                        onWakeAll: wakeAll,
                        onNewAgent: () => { setError(''); setNotice(''); setScreen('new-agent'); },
                    });
                }
                if (screen === 'config') {
                    return h(WorldConfig, {
                        world, config, models,
                        onBack: () => setScreen('overview'),
                        onSaved: async () => { await loadAll({ world, screen: 'config' }); },
                        setError,
                    });
                }
                if (screen === 'runtime') {
                    return h(WorldRuntime, {
                        world, worldData,
                        onBack: () => setScreen('overview'),
                        onChanged: reloadWorld,
                        setError,
                    });
                }
                if (screen === 'settings') {
                    return h(WorldSettings, {
                        world, worldData,
                        onBack: () => setScreen('overview'),
                        onRefresh: reloadWorld,
                        onOpenFile: setOpenFile,
                        setError,
                    });
                }
                if (screen === 'album') {
                    return h(WorldSection, {
                        title: '公共相册',
                        onBack: () => setScreen('overview'),
                        children: h(AlbumPane, { world, scope: 'world' }),
                    });
                }
                if (screen === 'chronicle') {
                    return h(WorldChronicle, {
                        world,
                        onBack: () => setScreen('overview'),
                        setError,
                    });
                }
                if (screen === 'buildings') {
                    return h(WorldBuildings, {
                        worldData,
                        onBack: () => setScreen('overview'),
                    });
                }
                if (screen === 'map') {
                    return h(WorldMap, {
                        world,
                        onBack: () => setScreen('overview'),
                        setError,
                    });
                }
                return h(WorldOverview, {
                    worldData,
                    onScreen: setScreen,
                    onNewWorld: () => setScreen('new-world'),
                });
            };

            const agentContent = () => {
                if (!agentData) return h('p', { className: 'zw-meta' }, error ? '' : '读取中…');
                return h(AgentView, {
                    world, agent, agentData, models, tab, setNotice,
                    onRefresh: refreshAgent,
                    onOpenFile: setOpenFile,
                    onDelete: deleteAgent,
                });
            };

            const heroState = agent
                ? `${sessionText(session)}${agentData && agentData.meta && agentData.meta.woke ? ' · 已唤醒过' : ''}`
                : `${worldData.state === 'running' ? '运行中' : '已停止'} · ${(worldData.agents || []).length} 个成员`;

            return h('div', { className: 'zw-studio-scroll', style: { '--accent': accent, '--on-accent': inkOn(accent) } },
                h('div', { className: 'zw zw-wide' },
                h('style', null, CSS),
                h('div', { className: 'zw-hero' },
                    h('div', { className: 'zw-hero-main' },
                        h('div', { className: 'zw-eyebrow' }, agent ? `AGENT · ${String(agent).toUpperCase()}` : `WORLD · ${String(worldData.id).toUpperCase()}`),
                        h('h2', { className: 'zw-title' }, agent ? (agentMeta ? agentMeta.name : agent) : worldData.name),
                        h('div', { className: 'zw-state' },
                            h('span', { className: 'zw-dot' + (agent ? (session && session.valid ? ' on' : '') : (worldData.state === 'running' ? ' on' : '')) }),
                            heroState)),
                    agent
                        ? ((session && session.running)
                            ? h('button', { className: 'zw-power ghost', onClick: stop }, '停止')
                            : h('button', { className: 'zw-power', onClick: wake, disabled: waking || !agentData },
                                waking ? '唤醒中…' : ((session && session.valid) ? '再唤醒' : '唤醒')))
                        : null,
                    onLeave ? h('button', { className: 'zw-btn', onClick: onLeave }, '回到对话') : null),
                (error || notice)
                    ? h(Banner, {
                        tone: error ? 'error' : 'info',
                        text: error || notice,
                        onDismiss: () => { setError(''); setNotice(''); },
                    })
                    : null,
                agent
                    ? h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn', onClick: leaveAgent }, '← 世界'),
                        (worldData.agents || []).length > 1
                            ? (worldData.agents || []).map((a) => h('button', {
                                key: a.id,
                                className: 'zw-chip',
                                'aria-pressed': a.id === agent ? 'true' : 'false',
                                style: { borderColor: a.id === agent ? a.color : undefined },
                                onClick: () => openAgent(a.id),
                            }, a.name))
                            : null,
                        h('span', { className: 'zw-spacer' }),
                        worlds.length > 1
                            ? h('select', {
                                className: 'zw-input', style: { width: 'auto', flex: '0 0 auto' },
                                value: world, title: '切换世界', 'aria-label': '切换世界',
                                onChange: (e) => { setOpenFile(null); setLoading(true); loadAll({ world: e.target.value, agent, tab }); },
                            }, worlds.map((w) => h('option', { key: w.id, value: w.id }, w.name || w.id)))
                            : null,
                        h('button', { className: 'zw-btn', onClick: () => { setLoading(true); loadAll({ world, agent, tab }); } }, '刷新'))
                    : h('div', { className: 'zw-console-nav', role: 'tablist', 'aria-label': 'THE WORLD 分区' },
                        WORLD_SCREENS.map(([id, label]) => h('button', {
                            key: id,
                            role: 'tab',
                            'aria-current': (screen === id || (id === 'roles' && screen === 'new-agent')) ? 'true' : 'false',
                            className: 'zw-btn',
                            onClick: () => { setScreen(id); setError(''); setNotice(''); },
                        }, label)),
                        h('span', { className: 'zw-spacer' }),
                        worlds.length > 1
                            ? h('select', {
                                className: 'zw-input', style: { width: 'auto', flex: '0 0 auto' },
                                value: world, title: '切换世界', 'aria-label': '切换世界',
                                onChange: (e) => { setOpenFile(null); setLoading(true); loadAll({ world: e.target.value }); },
                            }, worlds.map((w) => h('option', { key: w.id, value: w.id }, w.name || w.id)))
                            : null,
                        h('button', { className: 'zw-btn', onClick: () => { setLoading(true); loadAll({ world, screen }); } }, '刷新')),
                agent
                    ? h('div', { className: 'zw-tabs', role: 'tablist', 'aria-label': '角色内容标签' },
                        AGENT_TABS.map(([id, label]) => h('button', {
                            key: id,
                            role: 'tab',
                            'aria-selected': tab === id ? 'true' : 'false',
                            className: 'zw-tab',
                            onClick: () => setTab(id),
                        }, label)))
                    : null,
                agent ? agentContent() : worldContent(),
                openFile
                    ? h(ModalFile, {
                        world, scope: openFile.scope, agent: openFile.agent || agent,
                        path: openFile.path, readOnly: openFile.readOnly,
                        onClose: () => setOpenFile(null),
                    })
                    : null,
                confirmEl));
        }

        /**
         * 设置面板里的「THE WORLD」：只剩一张跳转卡。
         * 所有设置与内容都在主列控制台里，这里只报个状态、给个入口，
         * 免得维护第二份实现（同一 bundle、同一套鉴权，不是另一个服务）。
         */
        function Page() {
            const [state, setState] = React.useState({ loading: true, config: null, worlds: [], world: null });

            const load = React.useCallback(async () => {
                try {
                    const config = await api('/config');
                    if (!config.configured) {
                        setState({ loading: false, config, worlds: [], world: null });
                        return;
                    }
                    const json = await api('/worlds');
                    const worlds = json.worlds || [];
                    const world = worlds[0] ? await api('/world', { world: worlds[0].id }) : null;
                    setState({ loading: false, config, worlds, world });
                }
                catch (e) {
                    setState({ loading: false, config: null, worlds: [], world: null, error: String(e.message || e) });
                }
            }, []);
            React.useEffect(() => { load(); }, [load]);

            const openConsole = () => {
                studioTarget.open({ screen: 'overview' });
                const layout = ctxRef && ctxRef.get && ctxRef.get('layout');
                if (layout && typeof layout.selectPanel === 'function') {
                    try {
                        layout.selectPanel(STUDIO_PANEL_ID);
                        return;
                    }
                    catch { /* 落到下面的提示 */ }
                }
                setState((prev) => ({ ...prev, error: '这个客户端没有主列导航服务；用左侧栏的「THE WORLD」入口。' }));
            };

            if (state.loading) return h('div', { className: 'zw' }, h('style', null, CSS), h('p', { className: 'zw-meta' }, '读取中…'));

            if (!state.config || !state.config.configured) {
                return h('div', { className: 'zw' }, h('style', null, CSS),
                    h(Setup, { onDone: () => { load(); } }));
            }

            const world = state.world;
            const agents = (world && world.agents) || [];
            return h('div', { className: 'zw' },
                h('style', null, CSS),
                h('div', { className: 'zw-card' },
                    h('div', { className: 'zw-label' }, '控制台'),
                    h('div', { className: 'zw-meta' },
                        '世界、角色、内容编辑、运行与设置都在整页控制台里；这里只是入口。'),
                    h(Kv, { k: '世界', v: world ? `${world.name} · ${agents.length} 个成员` : '还没有世界' }),
                    h(Kv, { k: '状态', v: world ? (world.state === 'running' ? '运行中' : '已停止') : '—' }),
                    h(Kv, { k: '根目录', v: state.config.root || '—' }),
                    state.error ? h('p', { className: 'zw-error', role: 'alert' }, state.error) : null,
                    h('div', { className: 'zw-bar' },
                        h('button', { className: 'zw-btn primary', onClick: openConsole }, '打开控制台 →'),
                        h('span', { className: 'zw-spacer' }),
                        h('button', { className: 'zw-btn', onClick: load }, '刷新'))));
        }

        /**
         * 侧栏入口的图标。侧栏只给尺寸和选中态，标签由它自己从注册项里取，
         * 所以这里只画一个 glyph——不能包一层 span，否则会变成行内基线、图标被顶高。
         */
        function StudioIcon({ size }) {
            const edge = Number(size) || 16;
            return h('svg', {
                width: edge, height: edge, viewBox: '0 0 16 16',
                fill: 'none', stroke: 'currentColor', strokeWidth: 1.4,
                strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
            },
                h('path', { d: 'M2.2 12.6V4.2a1 1 0 0 1 1-1h9.6a1 1 0 0 1 1 1v8.4' }),
                h('path', { d: 'M2.2 12.6h11.6' }),
                h('path', { d: 'M5 6.4h6M5 8.8h4' }));
        }

        /**
         * 把侧栏暖炭挂到文档上，返回卸下它的函数。
         *
         * 挂在 document.head 的 <style> 上而不是组件里：侧栏在会话页、
         * 插件页、设置页都常驻，没有一个「侧栏组件」属于本插件，所以只能
         * 由插件自己声明一段全局样式，并在卸载时（ctx.effect 的清理）
         * 整段撤掉——不留残余，禁用插件就回到宿主的浅灰。
         */
        function mountRailTheme() {
            const tag = document.createElement('style');
            tag.dataset.plugin = 'dsh-zawaluduo';
            tag.dataset.pluginCss = 'dsh-zawaluduo/rail.css';
            tag.textContent = RAIL_CSS;
            document.head.appendChild(tag);
            return () => { tag.remove(); };
        }

        const exports = { inject: ['slots'] };
        Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
        exports.apply = function (ctx) {
            ctxRef = ctx;
            ctx.effect(() => () => { if (ctxRef === ctx) ctxRef = null; });
            ctx.effect(mountRailTheme, 'dsh-zawaluduo: 侧栏暖炭');
            ctx.slots.inject('settings.section', function () {
                return ctx.slots.register({ name: 'settings.section', id: 'zawaluduo', order: 29, label: 'THE WORLD' }, function () { return h(Page); });
            });
            // 控制台：主列整页 + 侧栏一行入口。
            // 和官方 Plugins / 任务页同一套做法：同一个 key 同时进 `main` 与
            // `sidebar.panellist`，点侧栏那行由 layout 服务选主列。
            // 两个 inject 都是可选的（`ctx.slots.inject` 只在插槽存在时回调），
            // 自定义客户端组合里没有 layout 时设置页照常工作，只是跳不过去。
            ctx.slots.inject('main', function () {
                return ctx.slots.register({ name: 'main', key: STUDIO_PANEL_ID }, function () {
                    return h(Studio, {
                        onLeave: () => {
                            const layout = ctx.get && ctx.get('layout');
                            if (!layout || typeof layout.selectPanel !== 'function')
                                return;
                            // 退出动画：React 会在 ~28ms 内把控制台卸载干净（实测），
                            // 纯 CSS 动画播不完。View Transition 先拍旧页面快照，
                            // 回调里换面板，再拍新页面；旧控制台在快照里继续播，
                            // 真身早没了，对话页在底下——「后面露出下一个页面」就是这么来的。
                            const reduced = typeof matchMedia === 'function'
                                && matchMedia('(prefers-reduced-motion: reduce)').matches;
                            if (reduced || typeof document.startViewTransition !== 'function') {
                                layout.selectPanel(null);
                                return;
                            }
                            try {
                                const transition = document.startViewTransition(() => {
                                    layout.selectPanel(null);
                                });
                                // 快照失败（同名元素重复、上一段过渡未结束）不能把面板卡住：
                                // 直接兜底切过去。finished 永远会 settle，不会悬着。
                                transition.finished.catch(() => { });
                            }
                            catch {
                                layout.selectPanel(null);
                            }
                        },
                    });
                });
            });
            ctx.slots.inject('sidebar.panellist', function () {
                return ctx.slots.register({
                    name: 'sidebar.panellist',
                    id: STUDIO_PANEL_ID,
                    order: 29,
                    label: 'THE WORLD',
                }, function () { return h(StudioIcon); });
            });
        };
        return exports;
    },
});
