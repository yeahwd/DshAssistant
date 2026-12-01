/** Self-contained theme for the script-free group workplace console. */
export const consoleStyle = `.gov-result{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}

:root {
  color-scheme: light dark;
  --paper:#f3f6fb; --surface:#fff; --soft:#f6f8fc; --line:#dfe5ef; --ink:#162a47; --muted:#54667e;
  --accent:#244fba; --tint:#eaf0ff; --good:#146647; --goodBg:#e5f5ec; --warn:#884907; --warnBg:#fff0d8;
  --violet:#6744b1; --violetBg:#f0ebfb;
  font:14px/1.55 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  color:var(--ink); background:var(--paper)
}
.departure-receipts small{display:block;overflow-wrap:anywhere}.withdrawal{border-top:1px solid var(--line);padding:12px 0;display:grid;gap:5px}.withdrawal header{display:flex;align-items:center;flex-wrap:wrap;gap:10px}.withdrawal summary{color:var(--accent);cursor:pointer}.withdrawal ol{padding-inline-start:24px}.withdrawal li+li{margin-top:6px}
.access-areas{display:flex;flex-wrap:wrap;gap:8px}.access-areas form{margin:0}.access-areas button[aria-current=page]{background:var(--tint);color:var(--accent);border-color:var(--accent)}
@media(prefers-color-scheme:dark){
  :root{--paper:#101720;--surface:#192331;--soft:#1f2a39;--line:#344257;--ink:#edf2fa;--muted:#afbed1;--accent:#aac5ff;--tint:#273853;--good:#9ae8be;--goodBg:#1c4035;--warn:#ffce8d;--warnBg:#453622;--violet:#d0b7ff;--violetBg:#352e49}
}
*{box-sizing:border-box}body,h1,h2,h3,p,ul,dl,dd,form{margin:0}
h1,h2,h3,b,strong,th{font-weight:600}h1{font-size:clamp(26px,2.55vw,36px);letter-spacing:-.045em;line-height:1.25}
h2{font-size:18px;line-height:1.4;letter-spacing:-.025em}h3{font-size:15px}p,td,dd,summary,.value{overflow-wrap:anywhere}
small,.muted,dt{color:var(--muted)}small{font-size:12px}a{color:var(--accent)}.glyph{width:18px;height:18px;flex:none;vertical-align:middle}
button,input,textarea,select{font:inherit;color:inherit}
button{border:1px solid var(--line);border-radius:7px;background:var(--surface);padding:7px 13px;cursor:pointer}
@media(hover:hover){button:hover{background:var(--tint);color:var(--accent)}}:is(button,a,input,select,textarea,summary):focus-visible{outline:3px solid #618df3;outline-offset:3px}
input,textarea,select{width:100%;min-width:0;border:1px solid var(--line);border-radius:7px;padding:8px 10px;background:var(--surface)}
input[type=checkbox]{width:18px;height:18px;accent-color:#315dcc}label{display:grid;gap:5px;font-size:13px}textarea{resize:vertical}
.primary{background:#315dcc;color:#fff;border-color:#315dcc}@media(hover:hover){.primary:hover{background:#244bb0;color:#fff}}
.layout{min-height:100vh;display:grid;grid-template-columns:224px minmax(0,1fr)}.layout>div{min-width:0}
aside{background:var(--surface);border-right:1px solid var(--line);padding:27px 16px 18px;display:flex;flex-direction:column;gap:32px;min-width:0}
.brand,.identity,.actions,.tags,.scope,.scope form,.scope label,.actionlink,.org-name,.panel-head,.coverage-head,.results{display:flex;align-items:center;gap:9px}
.brand{font-weight:650;font-size:18px;letter-spacing:-.03em;padding:0 7px}
.mark{width:35px;height:35px;border-radius:10px;background:linear-gradient(145deg,#446ee6,#2647aa);display:grid;place-items:center;flex:none}
.mark:before{content:'';height:13px;width:15px;border:2px solid white;border-left-width:5px;transform:skewY(-13deg);border-radius:2px}
nav,.nav-group{display:grid;gap:3px}nav{gap:22px}.nav-group>small{padding:0 13px 6px;font-size:12px;font-weight:550}
nav button{width:100%;display:flex;align-items:center;gap:11px;border:0;background:transparent;text-align:left;padding:10px 13px;color:var(--muted)}
nav button[aria-current]{background:var(--tint);color:var(--accent);font-weight:650}
.railfoot{margin-top:auto;padding:16px 8px 0;border-top:1px solid var(--line);color:var(--muted);font-size:12px}
.top{min-height:70px;background:var(--surface);border-bottom:1px solid var(--line);padding:12px clamp(16px,2.6vw,40px);display:flex;align-items:center;gap:14px;justify-content:space-between}
.identity,.actions,.tags{flex-wrap:wrap}.identity{min-width:0;overflow-wrap:anywhere}.identity b{font-size:15px}.scope select{width:auto;max-width:32vw}.scope label{color:var(--muted)}.scope button,.top form[action="/logout"] button{font-size:13px;padding:7px 10px}
.avatar{background:var(--tint);color:var(--accent);border-radius:50%;width:32px;height:32px;display:grid;place-items:center;font-weight:650}
main{width:min(1480px,100%);margin:auto;padding:clamp(24px,2.65vw,40px);display:grid;align-content:start;gap:18px}
.intro{display:grid;gap:7px;margin-bottom:4px}.intro p,.empty{color:var(--muted)}
.metrics,.tiles,.columns,.board{display:grid;gap:16px;min-width:0}
.metrics{grid-template-columns:repeat(4,minmax(0,1fr))}.tiles{grid-template-columns:repeat(auto-fit,minmax(min(168px,100%),1fr))}
.metric,.tile,.panel,.coverage{background:var(--surface);border:1px solid var(--line);border-radius:14px;min-width:0}
.metric{padding:20px;display:flex;gap:15px;align-items:center}.metric strong,.value{font-variant-numeric:tabular-nums;letter-spacing:-.04em;display:block;font-size:30px;line-height:1.2}
.metric small{display:block;margin-bottom:3px}.symbol,.org-name i{border-radius:11px;width:40px;height:40px;display:grid;place-items:center;flex:none}.symbol .glyph{width:21px;height:21px}
.blue{background:var(--tint);color:var(--accent)}.violet{background:var(--violetBg);color:var(--violet)}.green,.live,.success{background:var(--goodBg);color:var(--good)}.amber,.pending,.notice{background:var(--warnBg);color:var(--warn)}
.tile{padding:18px;min-height:92px}.tile button{width:100%;border:0;padding:0;text-align:left;background:transparent}
.board{grid-template-columns:minmax(0,2fr) minmax(240px,1fr);align-items:stretch}.board.single{grid-template-columns:minmax(0,1fr)}.board.lower{grid-template-columns:repeat(2,minmax(0,1fr))}
.panel{padding:22px;display:grid;gap:15px;align-content:start}.panel:target{outline:2px solid var(--accent);outline-offset:2px}.panel-head,.results{justify-content:space-between;gap:12px}
.counter{padding:3px 8px;background:var(--soft);border-radius:5px;font-size:12px;color:var(--muted)}
.coverage{display:flex;flex-direction:column;gap:6px;align-items:flex-start;padding:24px;color:#fff;border-color:#263a73;background:radial-gradient(ellipse at 105% 0%,#455eb1 0%,transparent 54%),linear-gradient(130deg,#1b2d62,#283d79)}
.coverage-head .symbol{background:#ffffff19;width:32px;height:32px}.coverage-head h2{color:white}.coverage>p{color:#dce6ff}
.ratio{margin-top:12px;display:flex;align-items:baseline;gap:8px}.ratio b{font-size:44px;color:#fff;letter-spacing:-.055em;line-height:1.05}.ratio span{font-size:20px}
progress,meter{appearance:none;display:block;border:0;border-radius:50px;overflow:hidden;height:6px}progress{width:100%;background:#536497;margin:6px 0 12px}progress::-webkit-progress-bar{background:#536497}progress::-moz-progress-bar{background:#a7c6ff}
progress::-webkit-progress-value{background:#a7c6ff}.coverage>form{margin-top:auto}.coverage .actionlink{color:#fff}
.org-name i{width:31px;height:31px;background:var(--tint);color:var(--accent);border-radius:8px}.org-name small,.block,.inbox-row small{display:block}.org-name b{font-size:13px}
.member-count{display:flex;align-items:center;gap:8px}.member-count b{min-width:1ch}meter{width:44px;background:var(--line)}meter::-webkit-meter-bar{height:6px;border:0;background:var(--line)}meter::-webkit-meter-optimum-value{background:#6b91d9}meter::-moz-meter-bar{background:#6b91d9}
.inbox-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}.inbox-row .symbol{width:32px;height:32px}
.columns{grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr))}.panel>form,.fields{display:grid;gap:12px;justify-items:start}.panel>form>label{width:100%}
.panel form[action="/console"]:is(:has(select[name="roleFilter"]),:has(input[name="actor"])){display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap}
.panel form[action="/console"]>label{width:auto;min-width:100px;max-width:100%}
.rows{list-style:none;padding:0}.rows li{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;padding:10px 0;border-top:1px solid var(--line)}.rows li:first-child{border-top:0}
.phase-records{display:grid;min-width:0;gap:16px}.phase-records table{min-width:640px}.phase-records th{white-space:nowrap}
.tablewrap{min-width:0;overflow:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:11px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
th{background:var(--soft);color:var(--muted);font-size:12px;white-space:nowrap}tr:last-child td{border-bottom:0}
#model-matrix td:first-child{min-width:12ch}td .actionlink,td .badge{white-space:nowrap}.badge{display:inline-block;padding:3px 9px;border-radius:20px;font-size:12px}.neutral,.withdrawn{background:var(--soft);color:var(--muted)}
tr:has(td :target){background:var(--tint)}.top form[action="/logout"] button{display:flex;align-items:center;gap:6px}
.notice{padding:12px;border-radius:8px}.notice.success{background:var(--goodBg);color:var(--good)}.empty{font-size:13px}.source{white-space:pre-wrap;overflow-wrap:anywhere}.mono{font-variant-numeric:tabular-nums}
.actionlink{gap:5px;color:var(--accent);background:transparent;border:0;padding:5px 3px;text-align:left;font-size:13px}.actionlink .glyph{width:15px;height:15px}
.model-edit{border:1px solid var(--line);border-radius:9px;padding:11px 14px}.model-edit summary,.mobile-nav summary{cursor:pointer}.model-edit summary .badge{margin-left:6px}
.model-edit form:has(input[name=upstream]){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:end;gap:12px;padding:16px 0}
.model-edit form>button{justify-self:start}.sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}
.mobile-nav{display:none}.auth{min-height:100vh;display:grid;align-content:center;justify-items:center;padding:24px}.auth .panel{width:min(420px,100%);padding:34px}.auth .brand{padding:0}.auth form{display:grid;gap:12px}.auth form>button{width:100%}
.org-layout{display:grid;grid-template-columns:clamp(205px,18vw,268px) minmax(0,1fr);align-items:start;gap:16px}
.org-directory{display:grid;gap:16px;min-width:0}.org-directory .columns{grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr))}
#department-tree{padding:18px 12px}#department-tree h2{padding:0 6px}
.org-tree,.org-tree ul{list-style:none;margin:0;padding:0}.org-tree{max-height:70vh;overflow:auto;padding:3px}
.org-tree ul{border-inline-start:1px solid var(--line);margin-inline-start:9px;padding-inline-start:7px}
.company-node+.company-node{border-top:1px solid var(--line);margin-top:6px;padding-top:6px}
.dept-choice{width:100%;display:flex;align-items:center;gap:7px;padding:8px 6px;border:0;background:transparent;text-align:start;font-size:13px}
.dept-choice span{flex:1;min-width:0;overflow-wrap:anywhere}.dept-choice small{font-variant-numeric:tabular-nums;color:var(--muted)}
.company-node>form .dept-choice{font-weight:600}.dept-choice[aria-current]{color:var(--accent);background:var(--tint);font-weight:600}
.dept-choice .glyph{width:16px;height:16px}.dept-node{position:relative}.dept-node>form{margin-inline-start:24px}
.dept-node>details>summary{position:absolute;inset-inline-start:0;top:1px;width:24px;height:32px;cursor:pointer;display:grid;place-items:center;list-style:none;color:var(--muted)}
.dept-node summary::-webkit-details-marker{display:none}.dept-node summary:before{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(-45deg)}
.dept-node details[open]>summary:before{transform:rotate(45deg)}
.member-scope{display:block;font-size:13px;font-weight:400;margin-top:5px;overflow-wrap:anywhere}
.org-directory table{min-width:520px}.org-directory td:first-child{min-width:8ch}.org-directory td:nth-child(2){min-width:14ch}.org-directory td .actions button{white-space:nowrap}
@media(max-width:920px){.org-layout{grid-template-columns:minmax(0,1fr)}.org-tree{max-height:38vh}}
@media(max-width:1200px){.board{grid-template-columns:minmax(0,1.8fr) minmax(195px,1fr)}.org-name{min-width:82px}.board .panel{padding:17px}.board th,.board td{padding:9px 6px}}
@media(max-width:1000px){.layout{grid-template-columns:176px minmax(0,1fr)}aside{padding:22px 10px}.top{flex-wrap:wrap}.metric{gap:8px;padding:14px}.board,.board.lower{grid-template-columns:minmax(0,1fr)}.coverage{display:grid;grid-template-columns:1fr auto;align-items:center;gap:8px}.coverage-head,.coverage progress{grid-column:1/-1}.coverage>p:nth-of-type(2){text-align:right}.ratio{margin:0}.coverage>form{grid-column:1/-1}}
@media(max-width:760px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:650px){
  .access-table table,.access-table tbody,.access-table tr{display:block;min-width:0;width:100%}
  .access-table thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .access-table tbody tr{padding:8px 0;border-bottom:1px solid var(--line)}
  .access-table td{display:grid;grid-template-columns:minmax(100px,40%) minmax(0,1fr);gap:10px;border:0;padding:4px 0;text-align:left}
  .access-table td::before{content:attr(data-label);color:var(--muted)}.access-table td>span{overflow-wrap:anywhere}
  .layout{display:block}aside{gap:8px;padding:13px 16px;border:0;border-bottom:1px solid var(--line)}aside>nav,.railfoot{display:none}.mobile-nav{display:block}
  .mobile-nav summary{color:var(--accent);padding:5px 7px}.mobile-nav nav{padding:10px 0}.mobile-nav .nav-group{grid-template-columns:repeat(2,minmax(0,1fr))}.mobile-nav .nav-group small{grid-column:1/-1}
  .brand{font-size:16px}.mark{width:29px;height:29px}.top{padding:10px 16px;gap:8px}.scope select{max-width:44vw}.identity{gap:6px}
  main{padding:22px 14px;gap:14px}.panel,.board .panel,.coverage{padding:16px}.metrics,.tiles,.columns,.board{gap:10px}.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .metric strong,.value{font-size:25px}.metric .symbol{width:33px;height:33px}.inbox-row{gap:7px}.board .org-name i{display:none}
  .model-edit form:has(input[name=upstream]){grid-template-columns:1fr}.scope label{font-size:12px}
}
`
