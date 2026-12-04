import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoBinary } from 'mongodb-memory-server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const downloadDir = path.resolve(__dirname, '../../../../.cache/mongodb-binaries');

const binaryPath = await MongoBinary.getPath({
  downloadDir,
  version: '7.0.14',
});

console.log('Cached mongod binary:', binaryPath);
