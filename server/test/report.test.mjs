import assert from 'node:assert/strict';
import { renderReport } from '../src/report.js';
const evil = '<img src=x onerror=alert(1)>';
const html = renderReport({
  title: `Board ${evil}`, generated: '2026-12-06T00:00:00Z', versions: { plugin: '0.39.0', easyeda: '4.1.126' },
  review: {
    findings: [
      { severity: 'info', rule: 'esd', where: 'X6', message: 'No ESD part', fix: 'Add one' },
      { severity: 'error', rule: 'decoupling', where: `NET_${evil}`, message: `Rail ${evil} has no capacitor`, fix: 'Add 100 nF', evidence: { pins: ['U1-1', evil] } },
      { severity: 'warning', rule: 'i2c-pullup', where: 'SDA', message: 'no pull-up', fix: 'x' },
    ],
    checked: ['decoupling per rail'], notChecked: ['anything that depends on a datasheet'], note: 'Heuristic.',
  },
  dfm: { standard: 'JLC FR4', checks: [{ name: 'Track', status: 'pass', value: '0.19 mm', limit: '>= 0.09' }, { name: 'Silk', status: 'not-checked', note: evil }] },
  drc: { total: 0, clearance: 0, unconnected: 0 },
});
assert.ok(!html.includes('<img'), 'hostile text from the design is escaped everywhere');
assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
assert.ok(!/https?:\/\//.test(html.replace(/<meta[^>]*>/g, '')), 'no external address in the page');
assert.match(html, /<b>1<\/b> error\(s\), <b>1<\/b> warning\(s\), <b>1<\/b> note\(s\)/);
assert.ok(html.indexOf('decoupling') < html.indexOf('i2c-pullup') && html.indexOf('i2c-pullup') < html.indexOf('esd'), 'errors first, then warnings, then notes');
assert.match(html, /No evidence recorded for this finding/, 'a finding without evidence says so');
assert.match(html, /Content-Security-Policy/);
assert.match(html, /What was NOT checked/);
assert.match(html, /not an approval/);
assert.match(html, /No errors at the time of the report/);
assert.equal(renderReport({ review: { findings: [] } }).includes('No findings from the rules that ran'), true);
console.log('report ok');
