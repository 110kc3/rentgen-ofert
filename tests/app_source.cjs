const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'scripts/templates/listings.html'), 'utf8');
module.exports = [...page.matchAll(/src="(app[^"?]*\.js)/g)].map(m => fs.readFileSync(path.join(root, 'site', m[1]), 'utf8')).join('\n');
