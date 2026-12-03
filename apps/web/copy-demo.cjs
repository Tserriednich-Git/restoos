const fs = require('node:fs');
const path = require('node:path');
fs.cpSync(path.join(__dirname,'../../demo'), path.join(__dirname,'public','demo'), {recursive:true});
