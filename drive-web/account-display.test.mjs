import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('../desktop/assets/app.js',import.meta.url),'utf8');
test('all displayed amounts use Italian grouping even with older Intl behavior',()=>{
 const snippet=app.slice(app.indexOf('const currency ='),app.indexOf('const num ='));
 const fmt=runInNewContext(snippet+'\nfmt',{});
 for(const [amount,expected] of [[376300,'3.763,00'],[194237,'1.942,37'],[182063,'1.820,63'],[213122,'2.131,22'],[0,'0,00'],[-213122,'-2.131,22'],[123456789,'1.234.567,89']])assert.equal(fmt(amount).replace(/\s*€/,'').replace(/−/g,'-'),expected);
 const legacyIntl={NumberFormat:class{constructor(locale,opts){const {useGrouping,...rest}=opts;return new Intl.NumberFormat(locale,rest);}}};
 const fallback=runInNewContext(snippet+'\nfmt',{Intl:legacyIntl});
 assert.equal(fallback(376300).replace(/\s*€/,'') ,'3.763,00');
});
