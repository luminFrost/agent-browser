#!/usr/bin/env node
// 업데이트 dmg 서명(작업 20261202-hardening, ADR-0013). 릴리스하는 Mac에서만 쓴다. 비밀 키는 저장소·GitHub에 두지 않는다.
//   node scripts/update-signing.mjs keygen [--key <경로>]   한 번만: 비밀 키(0600)를 만들고 공개 키를 출력한다
//   node scripts/update-signing.mjs sign <dmg> --sha256 <CI 지문> [--key <경로>]
//       받은 dmg의 SHA-256이 CI 실행 기록의 지문(dmg SHA-256)과 같을 때만 <dmg>.sig(버전 + dmg SHA-256 글에 대한 ed25519 서명, base64)를 쓴다.
//                                                       버전은 dmg 이름(Agent-Browser-<버전>-arm64.dmg)에서 읽는다
//   node scripts/update-signing.mjs pubkey [--key <경로>]    비밀 키에서 공개 키를 다시 출력한다
// 앱은 src/browser/updateSignature.ts의 공개 키로 확인한다.
import { Buffer } from 'node:buffer';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';

const DEFAULT_KEY = `${homedir()}/.config/agent-browser/update-signing-key.pem`;
/** dmg 이름(package.json build.dmg.artifactName). 버전을 여기서 읽는다 */
const DMG_NAME = /(?:^|\/)Agent-Browser-(\d+\.\d+\.\d+)-arm64\.dmg$/;
/** 서명하는 글: src/browser/updateSignature.ts의 signedMessage와 같아야 한다 */
const signedMessage = (version, sha256Hex) => Buffer.from(`agent-browser-update\nversion=${version}\nsha256=${sha256Hex}\n`);

const fail = (message) => { console.error(`update-signing: ${message}`); process.exit(1); };
const args = process.argv.slice(2);
const command = args[0];
const keyAt = args.indexOf('--key');
const keyPath = keyAt >= 0 ? args[keyAt + 1] : DEFAULT_KEY;
const shaAt = args.indexOf('--sha256');
/** CI가 실행 기록에 남긴 dmg 지문(서명 전 바꿔치기 막기, ADR-0013) */
const expectedSha256 = shaAt >= 0 ? (args[shaAt + 1] ?? '').trim().toLowerCase() : undefined;
if (!keyPath) fail('--key 뒤에 경로가 없다');

const readPrivateKey = () => {
  if (!existsSync(keyPath)) fail(`비밀 키가 없다: ${keyPath} (처음이면 keygen)`);
  const key = createPrivateKey(readFileSync(keyPath));
  if (key.asymmetricKeyType !== 'ed25519') fail(`ed25519 키가 아니다: ${keyPath}`);
  return key;
};
const publicPem = (privateKey) => createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();

if (command === 'keygen') {
  if (existsSync(keyPath)) fail(`키가 이미 있다: ${keyPath} (덮어쓰면 이미 깐 앱이 업데이트를 못 받는다)`);
  const { privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  console.log(`비밀 키: ${keyPath} (이 Mac에만 둔다. 저장소·GitHub에 올리지 않는다)`);
  console.log('아래 공개 키를 src/browser/updateSignature.ts의 UPDATE_PUBLIC_KEY_PEM에 넣는다:');
  process.stdout.write(publicPem(privateKey));
} else if (command === 'sign') {
  const dmg = args[1];
  if (!dmg || dmg.startsWith('--') || !existsSync(dmg)) fail(`서명할 dmg가 없다: ${dmg ?? '(없음)'}`);
  if (!expectedSha256 || !/^[0-9a-f]{64}$/.test(expectedSha256)) fail('--sha256 <CI 실행 기록의 dmg SHA-256>이 필요하다(docs/setup.md Release 4)');
  const version = DMG_NAME.exec(dmg)?.[1];
  if (!version) fail(`dmg 이름에서 버전을 읽지 못했다(Agent-Browser-<버전>-arm64.dmg여야 한다): ${dmg}`);
  const key = readPrivateKey();
  const hash = createHash('sha256');
  await pipeline(createReadStream(dmg), hash);
  const sha256 = hash.digest('hex');
  if (sha256 !== expectedSha256) fail(`지문이 다르다: 받은 dmg ${sha256}, CI ${expectedSha256}. 서명하지 않는다(dmg가 바뀌었을 수 있다)`);
  const signature = sign(null, signedMessage(version, sha256), key).toString('base64');
  writeFileSync(`${dmg}.sig`, `${signature}\n`);
  console.log(`서명: ${dmg}.sig (버전 ${version}, SHA-256 ${sha256})`);
} else if (command === 'pubkey') {
  process.stdout.write(publicPem(readPrivateKey()));
} else {
  fail('명령: keygen | sign <dmg> | pubkey  (공통: --key <비밀 키 경로>)');
}
