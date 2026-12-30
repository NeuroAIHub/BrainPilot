export const taskStyles=`
.bt-method-choice,.bt-offer{display:flex;align-items:center;gap:8px;padding:10px 12px;background:var(--wash);border-radius:8px;font-size:13px}
.bt-offer{margin-top:10px;flex:none}
.bt-offer div{flex:1;max-height:92px;overflow:auto}
.bt-offer button{flex:none}
.bt-root{flex:1;min-height:0;display:grid;grid-template-columns:clamp(215px,24%,300px) 1fr;line-height:1.5}
.bt-root aside,.bt-page,.bt-panel{display:flex;flex-direction:column;min-height:0}
.bt-root aside{padding:14px 10px;background:var(--wash);border-right:1px solid var(--line)}
.bt-root aside header,.bt-page>header,.bt-page>footer,.bt-label,.bt-alert,.bt-results{display:flex;align-items:center;gap:10px;flex:none}
.bt-root aside header{padding-inline:5px}
.bt-root aside header button{height:37px}
.bt-new,.bt-page>footer small,.bt-alert span{flex:1}
.bt-pages{display:flex;justify-content:space-evenly;gap:4px;padding-top:6px}.bt-pages button{padding-inline:6px}
.bt-items{overflow:auto;flex:1;margin-top:14px;overscroll-behavior:contain}
.bt-items>small{display:block;line-height:1.7;padding:10px}
.bt-items button{width:100%;padding:12px;display:grid;gap:6px;grid-template-columns:1fr;border:none;text-align:left;background:transparent}
.bt-items button span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.bt-panel{padding:0 clamp(18px,2.6vw,38px);max-width:1030px;width:100%;margin-inline:auto;overflow-wrap:anywhere}
.bt-page{flex:1}
.bt-page>header{padding:14px 0;border-bottom:1px solid var(--line)}
.bt-page>header h2{margin-right:auto;font-size:19px}
.bt-scroll{min-height:0;overflow:auto;overscroll-behavior:contain;flex:1;padding:12px 2px}
.bt-page>footer{padding:13px 0;border-top:1px solid var(--line)}
.bt-page nav{display:flex;padding:3px;border-radius:9px;background:var(--wash)}
.bt-page nav button{border:none;background:none;padding:6px 12px}
.bt-page nav button[aria-pressed=true]{color:var(--accent);background:var(--bg);box-shadow:0 1px 3px #0002}
.bt-label{justify-content:space-between;margin:5px 0}
.bt-label label,.bt-label b{font-weight:600}
.bt-label .bt-link{color:var(--accent);background:none;padding:3px;border:0}
.bt-page textarea,.bt-page input:not([type=checkbox]){width:100%;border:1px solid var(--line);border-radius:7px;background:var(--bg);font:inherit;color:inherit;padding:6px 8px}
.bt-page textarea{padding:10px;resize:vertical;min-height:55px;max-height:25vh}
.bt-page table{width:100%;border-collapse:collapse;text-align:left;margin-block:10px;table-layout:fixed}
.bt-page th,.bt-page td{padding:3px 5px;overflow-wrap:anywhere}
.bt-page table:has(input) :is(td,th):last-child{width:40px}
.bt-page th{font-weight:500;font-size:13px;color:var(--muted)}
.bt-page table:not(:has(input)) :is(td,th){padding:6px 8px;border-bottom:1px solid var(--line)}
.bt-page em{font-style:normal;color:var(--muted)}
.bt-page .bt-erase{font-size:19px;line-height:1;border:0;padding:5px;color:var(--muted)}
.bt-info{padding:12px 16px;margin:12px 0;background:var(--wash);border-radius:8px}
.bt-info p,.bt-scroll p,.bt-scroll h3{margin:6px 0;white-space:pre-wrap}
.bt-model{display:flex;align-items:center;gap:6px;margin-top:10px}
.bt-page details{border-top:1px solid var(--line);padding:12px 0}
.bt-page summary{cursor:pointer;font-weight:550}
.bt-title{font-size:16px;font-weight:550}
.bt-dispute{display:flex;align-items:flex-start;gap:14px;margin:0 0 8px}.bt-dispute b{flex:none}
.bt-means{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:14px;padding:0 0 10px}
.bt-means>div{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;padding:11px 15px;border-radius:9px;background:var(--wash)}
.bt-means strong{font-size:23px;letter-spacing:-.03em;color:var(--accent);font-variant-numeric:tabular-nums}
.bt-means small{grid-column:1/-1}
.bt-results{justify-content:space-between;padding:2px 0}
.bt-report>div{margin:8px 0 16px}
.bt-report{padding:8px 0;line-height:1.75}
.bt-chart{width:100%;max-height:49vh;object-fit:contain;margin:6px 0}
.bt-activity{list-style:none;padding:0;margin:12px 0;display:grid;gap:14px}
.bt-activity li{display:grid;grid-template-columns:54px 100px 1fr;gap:5px}
.bt-activity b{font-weight:550}
.bt-digests{display:grid;gap:4px;user-select:text}
.bt-alert,.bt-problem,.bt-root [role=alert]{color:var(--dsw-alias-state-error-primary,#b3472d);padding:9px 0}
.np-lab .bp-task-launch{color:var(--accent);border-color:currentColor}
@media(max-width:1050px){.np-lab .bp-actions{gap:5px}.np-lab .bp-actions button{padding-inline:8px}.np-lab .bp-actions small{display:none}}
`
