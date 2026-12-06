// One-file offline HTML review report (task #85). Pure function: data in, HTML text out. No network, no external files, no scripts from
// elsewhere. Every string that came from a design (part names, net names, messages) is escaped: a net called "<img onerror=...>" is text.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ORDER = { error: 0, blocker: 0, fail: 0, warning: 1, warn: 1, info: 2 };
const sev = f => String(f.severity ?? 'info').toLowerCase();

/**
 * data: { title, generated (ISO), versions:{plugin,server,easyeda,...}, review:{findings,counts,checked,notChecked,note}, designCheck?, dfm?, drc? }
 * Findings keep their evidence; a finding with none says so (the report never invents evidence).
 */
export function renderReport(data) {
  const findings = [...(data.review?.findings ?? [])].sort((a, b) => (ORDER[sev(a)] ?? 3) - (ORDER[sev(b)] ?? 3) || String(a.where).localeCompare(String(b.where)));
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[sev(f) === 'error' ? 'error' : sev(f) === 'warning' ? 'warning' : 'info']++;
  const ver = Object.entries(data.versions ?? {}).filter(([, v]) => v).map(([k, v]) => `${esc(k)} ${esc(v)}`).join(' &middot; ');
  const rows = findings.map((f, i) => {
    const s = sev(f);
    const ev = f.evidence ? `<pre>${esc(JSON.stringify(f.evidence, null, 1))}</pre>` : '<p class="muted">No evidence recorded for this finding: treat it as a lead.</p>';
    return `<article class="f ${esc(s)}" data-sev="${esc(s)}" data-text="${esc(`${f.rule} ${f.where} ${f.message}`.toLowerCase())}">
<h3><span class="badge ${esc(s)}">${esc(s)}</span> <code>${esc(f.rule)}</code> at <b>${esc(f.where)}</b></h3>
<p>${esc(f.message)}</p>
<p class="fix"><b>Fix:</b> ${esc(f.fix ?? 'no suggestion')}</p>
<details><summary>Evidence</summary>${ev}</details>
</article>`;
  }).join('\n');
  const list = (title, items) => items?.length ? `<h2>${esc(title)}</h2><ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const dfm = data.dfm ? `<h2>Manufacturing limits (${esc(data.dfm.standard)})</h2>
<table><thead><tr><th>Check</th><th>Result</th><th>Value</th><th>Limit</th></tr></thead><tbody>${data.dfm.checks.map(c =>
    `<tr class="${esc(c.status)}"><td>${esc(c.name)}</td><td>${esc(c.status)}</td><td>${esc(c.value ?? '')}</td><td>${esc(c.limit ?? '')}${c.note ? `<br><span class="muted">${esc(c.note)}</span>` : ''}</td></tr>`).join('')}</tbody></table>` : '';
  const drc = data.drc ? `<h2>Design rule check</h2><p>${data.drc.total === 0 ? 'No errors at the time of the report.' : `${esc(data.drc.total)} error(s): ${esc(data.drc.clearance)} clearance, ${esc(data.drc.unconnected)} unconnected.`}</p>` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Review: ${esc(data.title ?? 'EasyEDA design')}</title>
<style>
:root{--bg:#fff;--fg:#1b1f24;--mut:#667;--line:#d8dde3;--err:#b42318;--warn:#b54708;--info:#175cd3;--ok:#067647}
@media(prefers-color-scheme:dark){:root{--bg:#14171c;--fg:#e6e9ee;--mut:#9aa4b2;--line:#2c333d}}
body{font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg);max-width:980px;margin:2rem auto;padding:0 1rem}
h1{margin:.2rem 0}h2{margin-top:2rem;border-bottom:1px solid var(--line);padding-bottom:.2rem}
.muted{color:var(--mut)}.bar{display:flex;gap:.5rem;flex-wrap:wrap;margin:1rem 0}
button,input{font:inherit;padding:.3rem .7rem;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
button.on{border-color:var(--fg);font-weight:600}
.f{border:1px solid var(--line);border-left-width:5px;border-radius:6px;padding:.4rem 1rem;margin:.6rem 0}
.f.error{border-left-color:var(--err)}.f.warning{border-left-color:var(--warn)}.f.info{border-left-color:var(--info)}
.badge{font-size:.75rem;text-transform:uppercase;padding:.1rem .45rem;border-radius:4px;color:#fff}.badge.error{background:var(--err)}.badge.warning{background:var(--warn)}.badge.info{background:var(--info)}
pre{white-space:pre-wrap;word-break:break-word;background:rgba(127,127,127,.12);padding:.5rem;border-radius:4px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid var(--line);padding:.3rem .5rem;text-align:left;vertical-align:top}
tr.fail td:nth-child(2){color:var(--err);font-weight:600}tr.pass td:nth-child(2){color:var(--ok)}tr.warn td:nth-child(2){color:var(--warn)}
.note{border:1px solid var(--line);border-radius:6px;padding:.6rem 1rem;background:rgba(127,127,127,.08)}
@media print{button,input,.bar{display:none}.f{break-inside:avoid}}
</style></head><body>
<h1>Design review: ${esc(data.title ?? 'EasyEDA design')}</h1>
<p class="muted">Generated ${esc(data.generated ?? '')} &middot; ${ver}</p>
<p class="note"><b>This is a list of leads, not an approval.</b> ${esc(data.review?.note ?? 'The rules read net and part names, not datasheets.')} A clean report does not mean the board works or is ready for manufacturing.</p>
<h2>Summary</h2>
<p><b>${counts.error}</b> error(s), <b>${counts.warning}</b> warning(s), <b>${counts.info}</b> note(s) from ${esc(data.review?.checked?.length ?? 0)} rule groups.</p>
<div class="bar"><button data-f="all" class="on">All (${findings.length})</button><button data-f="error">Errors (${counts.error})</button><button data-f="warning">Warnings (${counts.warning})</button><button data-f="info">Notes (${counts.info})</button><input id="q" type="search" placeholder="search" aria-label="search findings"></div>
<section id="list">
${rows || '<p>No findings from the rules that ran. See what was not checked below.</p>'}
</section>
${dfm}${drc}
${list('What was checked', data.review?.checked)}
${list('What was NOT checked', data.review?.notChecked)}
<script>
(function(){var cur='all',q=document.getElementById('q'),items=[].slice.call(document.querySelectorAll('.f'));
function show(){var t=q.value.toLowerCase();items.forEach(function(e){e.style.display=(cur==='all'||e.dataset.sev===cur)&&(!t||e.dataset.text.indexOf(t)>-1)?'':'none'})}
[].slice.call(document.querySelectorAll('button[data-f]')).forEach(function(b){b.onclick=function(){cur=b.dataset.f;[].slice.call(document.querySelectorAll('button[data-f]')).forEach(function(x){x.className=x===b?'on':''});show()}});
q.oninput=show})();
</script>
</body></html>
`;
}
