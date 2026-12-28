const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fix-dots-copy-'));
try {
  const source = process.argv[2];
  const result = {nativeCopy: 'NOT_RUN', contentCopy: 'NOT_RUN'};
  try {
    fs.copyFileSync(source, path.join(root, 'native.json'));
    result.nativeCopy = 'PASS';
  } catch (error) {
    result.nativeCopy = 'FAIL';
    result.code = error.code;
    result.errno = error.errno;
  }
  const bytes = fs.readFileSync(source);
  fs.writeFileSync(path.join(root, 'content.json'), bytes);
  const hash = b => crypto.createHash('sha256').update(b).digest('hex');
  if (hash(bytes) !== hash(fs.readFileSync(path.join(root, 'content.json')))) throw new Error('Content copy mismatch');
  result.contentCopy = 'PASS';
  console.log(JSON.stringify(result));
} finally {
  for (const name of fs.readdirSync(root)) fs.unlinkSync(path.join(root, name));
  fs.rmdirSync(root);
}
