export const labCss=`
.np-trigger.np-trigger-wide{--np-native-icon-x:19px;padding-left:37px;color:var(--dsw-alias-label-primary,currentColor)}
.np-trigger.np-trigger-wide :is(span,svg){position:static}
.np-trigger.np-trigger-wide{padding-left:10px}
.np-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,#80808018)}
.np-lab{--ink:var(--dsw-alias-label-primary,#16191f);--muted:var(--dsw-alias-label-secondary,#666b73);--bg:var(--dsw-alias-bg-layer-1,#fff);--wash:var(--dsw-specific-sidebar-fill,#f7f8fa);--line:var(--dsw-alias-border-l2,#8883);--accent:var(--dsw-alias-state-business-primary,#4176e6);--tint:color-mix(in srgb,var(--accent) 9%,var(--bg));box-sizing:border-box;position:fixed;inset:0;margin:auto;width:min(1376px,calc(100vw - 32px));height:min(896px,calc(100dvh - 32px));max-width:none;max-height:none;overflow:hidden;background:var(--bg);color:var(--ink);border:1px solid var(--line);box-shadow:0 18px 60px #0003;border-radius:16px;padding:0;font:14px/1.5 var(--dsw-font-family,system-ui);pointer-events:auto}
.np-lab::backdrop{background:#080e1c55}
.np-lab *{box-sizing:border-box;min-width:0}
.np-lab [hidden]{display:none!important}
.np-lab :where(h2,h3,p,pre){margin:0}
.np-lab :where(button,input,textarea,select){font:inherit;color:inherit}
.np-lab :where(button){cursor:pointer;border:1px solid var(--line);background:var(--bg);display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:7px 12px;border-radius:8px;line-height:1.4}
.np-lab :where(button:not(:disabled):hover,button[aria-pressed=true]){color:var(--accent);background:var(--tint)}
.np-lab button:disabled{opacity:.55;cursor:default}
.np-lab :focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.np-lab small,.np-lab .bp-sub,.np-lab .bp-hint,.np-lab .bp-count{font-size:13px;color:var(--muted)}
.np-lab .np-primary{background:var(--accent);color:white;border-color:transparent}
.np-lab .np-primary:hover{filter:brightness(.94)}
.bp-inner{display:flex;flex-direction:column;height:100%}
.bp-header,.bp-actions,.bp-source header,.bp-books header,.np-companion footer,.bp-review nav{display:flex;align-items:center;gap:10px;flex:none}
.bp-header{padding:10px 18px;border-bottom:1px solid var(--line);min-height:54px}
.bp-header strong{font-weight:650;font-size:17px;letter-spacing:-.03em}
.bp-header svg{width:24px!important;height:24px!important;color:var(--accent)}
.bp-header button:last-child{font-size:23px;line-height:1;border:0;width:32px;padding:5px}
.bp-home{flex:1;display:grid;grid-template-rows:auto minmax(0,1fr);min-height:0}
.bp-actions{padding:14px 20px;flex-wrap:wrap;border-bottom:1px solid var(--line)}
.bp-source{display:grid;grid-template-columns:clamp(255px,26%,350px) minmax(0,1fr);height:100%;min-height:0}
.bp-source>aside{padding:18px 12px 0;display:flex;flex-direction:column;gap:10px;min-height:0;background:var(--wash);border-right:1px solid var(--line)}
.np-lab h3{font-size:16px;font-weight:600;line-height:1.45}
.bp-source aside h3{padding-inline:8px}
.np-lab input[type=search],.bp-review textarea{border:1px solid var(--line);border-radius:8px;padding:8px 10px;background:var(--bg);font-size:14px}
.bp-count{display:flex;align-items:center;padding-inline:8px;justify-content:space-between;min-height:24px}
.bp-count button{padding:0 5px;border:none;background:transparent;color:var(--accent)}
.bp-list,.bp-evidence,.bp-books article{overflow:auto;min-height:0;overscroll-behavior:contain}
.bp-list button{display:flex;flex-direction:column;align-items:stretch;width:100%;gap:2px;padding:10px;background:transparent;border:0;text-align:left;overflow-wrap:anywhere}
.bp-list button[aria-pressed=true]{background:var(--tint);color:var(--accent);font-weight:550}
.bp-list button small{font-size:12px;font-weight:400}
.bp-source>article{min-height:0;display:flex;flex-direction:column;padding:0 24px}
.bp-source header,.bp-books header{padding:16px 0}
.bp-source header b{margin-right:auto}
.bp-evidence{padding:6px 2px 16px}
.np-lab h2{font-size:clamp(18px,1.6vw,23px);line-height:1.4;font-weight:600;text-wrap:pretty;letter-spacing:-.02em}
.bp-hint{margin:6px 0 20px}
.bp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(273px,100%),1fr));gap:22px}
.bp-record{border-top:1px solid var(--line);overflow-wrap:anywhere;padding-top:12px}
.bp-record>div,.bp-record nav{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.bp-record>div{justify-content:space-between;color:var(--muted);font-size:13px}
.bp-record>div button{font-size:19px;border:none;padding:0 6px}
.bp-record h3{margin:.3em 0}
.bp-record p{margin:7px 0}
.bp-record strong{font-size:18px;color:var(--accent)}
.bp-record a{color:var(--accent);display:inline-block;margin-top:6px;text-decoration:none;font-size:13px}
.bp-record a:hover{text-decoration:underline}
.bp-evidence details{margin-top:20px;padding-block:12px;border-top:1px solid var(--line)}
.bp-evidence summary{cursor:pointer}
.bp-evidence details p{padding-top:8px;color:var(--muted)}
.np-companion,.bp-books{min-height:0;flex:1;display:flex;flex-direction:column}
.np-companion .np-resource{flex:1;min-height:0}
.np-resource iframe{display:block;width:100%;height:100%;border:0;background:white}
.np-companion footer{padding:8px 18px;font-size:13px;color:var(--muted);border-top:1px solid var(--line)}
.np-companion footer>span{margin-right:auto}
.bp-books{max-width:900px;margin:auto;width:100%;padding:0 18px 20px}
.bp-books .bp-list button{border-top:1px solid var(--line);border-radius:0;padding:18px 10px}
.bp-books .bp-list span{color:var(--muted)}
.bp-books article pre{white-space:pre-wrap;overflow-wrap:anywhere;font-family:inherit;line-height:1.7}
.np-wait{display:flex;align-items:center;justify-content:center;gap:14px;flex:1}
.bp-mask{position:absolute;inset:0;background:#080e1c55;display:grid;place-items:center;z-index:201}
.bp-review{display:grid;gap:16px;padding:24px;width:min(610px,94%);max-height:94%;border-radius:14px;background:var(--bg);overflow:auto}
.bp-review textarea{width:100%;height:min(38vh,320px);resize:vertical;line-height:1.6}
.bp-review nav{justify-content:flex-end}
.np-lab .np-shell{inset:0;position:relative;flex:1;min-height:0;border:0;border-radius:0;box-shadow:none;grid-template-rows:46px minmax(0,1fr) 68px}
.np-lab .np-shell .np-main,.np-lab .np-signal-main{display:grid;grid-template-columns:minmax(0,1fr) clamp(216px,22vw,300px)}
.np-lab .np-side{display:block}
.np-lab .np-plane{container-type:size}
.np-lab .np-frame{position:relative}
.np-lab .np-frame canvas{display:block;width:100%;height:auto}
.np-lab .np-plane:focus-visible{outline-width:3px}
.np-lab .np-picker-anchor{position:absolute;inset:0;display:grid;place-items:center;pointer-events:auto;background:#0002}
.np-lab .np-picker{width:min(660px,94%);height:min(540px,94%)}
.np-lab .np-top{grid-template-columns:auto 1fr auto}
.np-lab .np-readout{gap:5px}
.np-lab .np-loading{z-index:95}
.np-lab .bp-start{background:var(--bg);width:95px;color:var(--ink);padding:3px;border:1px solid var(--line);display:block;border-radius:4px}
.np-lab .np-side.np-signal-controls{display:flex;flex-direction:column;gap:8px}
.np-lab .np-picker-empty strong,.np-lab .np-picker-name,.np-lab .np-picker-title h2{color:var(--ink)}
.np-lab .np-picker-empty{color:var(--muted)}
.np-lab .np-plane-label{color:white}
.bp-inner>.np-picker-anchor{top:55px}
.np-lab .np-picker{border-radius:14px;overflow:hidden}
.np-lab .np-signal-row .np-signal-label{font-size:12px}
.np-lab .np-warning{line-height:1.45}
.np-lab .np-side .np-kv{gap:8px}
.np-lab .np-signal-controls .np-section{padding:5px}
.np-lab .np-frame{pointer-events:auto}
@media(max-width:1060px){.bp-actions{gap:6px;padding:11px 13px}.bp-actions button{padding:8px}.bp-grid{gap:16px}.bp-source>article{padding:0 16px}.bp-evidence{padding-top:0}.bp-header small{display:none}}
@media(max-width:850px){.bp-actions small,.bp-sub{display:none}.np-lab{inset:0;width:100vw;height:100dvh;border-radius:0}.bp-source{grid-template-columns:218px 1fr}.np-lab .np-side{padding:8px}.bp-header,.bp-actions{padding:7px}.np-lab .np-timebar{grid-template-columns:112px 1fr}.np-lab .np-analysis{gap:5px;padding:8px}}
.bp-study,.bp-handoff{display:flex;flex:1;flex-direction:column;min-height:0}
.bp-study header,.bp-study footer,.bp-question,.bp-method-links{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0}
.bp-study header{border-bottom:1px solid var(--line);padding:11px 22px}
.bp-study nav{display:flex;align-items:center;padding:3px;border-radius:10px;background:var(--wash)}
.bp-study nav button{background:none;border:none;padding:6px 13px}
.bp-study nav button[aria-pressed=true]{background:var(--bg);color:var(--accent);box-shadow:0 1px 4px #0001;font-weight:600}
.bp-study>pre,.bp-study>.bp-list{white-space:pre-wrap;line-height:1.65;overflow-wrap:anywhere;overflow:auto;padding:20px 24px;width:min(980px,100%);margin-inline:auto}
.bp-study>.bp-list button{padding:15px 10px;border-top:1px solid var(--line);border-radius:0}
.bp-match{display:grid;grid-template-columns:minmax(235px,32%) 1fr;flex:1;min-height:0}
.bp-match aside{display:flex;flex-direction:column;gap:10px;padding:16px 12px 0;background:var(--wash);border-right:1px solid var(--line)}
.bp-match aside>small{padding:0 9px;display:flex;align-items:center;justify-content:space-between}
.bp-match aside,.bp-match article{min-height:0}
.bp-match article{display:flex;flex-direction:column;padding:16px 24px 0;gap:12px}
.bp-match .bp-list button{gap:5px}
.bp-match .bp-list button[aria-pressed=true]{font-weight:600}
.bp-match .bp-list button small{font-size:12px}
.bp-question label{font-size:18px;font-weight:600}
.bp-question button,.bp-method-links button,.bp-match aside>small button{padding:2px 3px;color:var(--accent);border:none;background:transparent}
.bp-study textarea{width:100%;padding:10px 12px;font:inherit;line-height:1.55;background:var(--bg);border:1px solid var(--line);border-radius:10px;resize:none}
.bp-match textarea{flex:none}
.bp-chosen{padding-block:12px;overflow:auto;overflow-wrap:anywhere;flex:1;border-top:1px solid var(--line)}
.bp-chosen small,.bp-chosen p{display:block;margin:7px 0}
.bp-chosen p[role=alert]{color:var(--dsw-alias-state-error-primary,#c44)}
.bp-method-links{justify-content:start;gap:18px}
.bp-method-links a{color:var(--accent);text-decoration:none}
.bp-study footer{border-top:1px solid var(--line);padding:13px 0}
.bp-study footer small{flex:1}
.bp-handoff{width:min(850px,100%);margin-inline:auto;padding:0 20px;gap:12px}
.bp-handoff header{border-bottom:0;padding:12px 0 0}
.bp-handoff textarea{flex:1;min-height:110px}
@media(max-height:620px){.bp-match article{gap:6px;padding-top:10px}.bp-study footer,.bp-study header{padding-block:7px}.bp-chosen small,.bp-chosen p{margin:4px 0}}
.bp-chosen summary{cursor:pointer;color:var(--muted);font-size:13px}
.bp-method-links{margin-top:10px}
`
