import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('Calendar has a full-width card before notification settings with responsive controls',()=>{
 const app=readFileSync(new URL('../desktop/assets/app.js',import.meta.url),'utf8'),settings=app.slice(app.indexOf('function renderSettings(){'),app.indexOf('async function chooseStorageFolder'));
 const ui=readFileSync(new URL('./calendar-ui.mjs',import.meta.url),'utf8'),css=readFileSync(new URL('../desktop/assets/styles.css',import.meta.url),'utf8');
 assert.ok(settings.indexOf('qcal-card')<settings.indexOf('renderNotificationSettings()'));
 assert.match(settings,/qcal-card/);assert.match(ui,/qcal-fields/);assert.match(ui,/qcal-toggle/);
 assert.match(css,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
 assert.match(css,/\.qcal-toggle input\[type=checkbox\].*width:18px!important/);
 assert.match(css,/@media\(max-width:680px\)\{\.qcal-fields,\.qcal-toggles\{grid-template-columns:1fr\}/);
});
