// 업데이트 dmg의 서명 확인(작업 20261202-hardening H5, ADR-0013).
// 릴리스할 때 이 Mac에만 있는 비밀 키(ed25519)로 "버전 + dmg SHA-256"을 적은 글에 서명한다(scripts/update-signing.mjs와 같은 형식).
// 버전을 함께 묶어, 옛 버전에 정상 서명한 dmg를 새 버전 이름으로 다시 올려도 통과하지 못한다(되돌리기 공격).
// 앱은 아래 공개 키로 확인한 뒤에만 설치 스크립트를 띄운다. 비밀 키는 GitHub에 없으므로 계정이 털려도 가짜 dmg는 통과하지 못한다.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
export { signatureAssetName } from './update';

/** 업데이트 서명 공개 키(ed25519, SPKI PEM). 비밀 키는 릴리스하는 Mac의 ~/.config/agent-browser/update-signing-key.pem에만 있다 */
export const UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAttDTYoB3vkKOc5WwJ0bFXI6ldCZNBqhZZC55aIZ62BM=
-----END PUBLIC KEY-----
`;

/** ed25519 서명 길이(바이트) */
const SIGNATURE_BYTES = 64;

/** 서명하는 글: 줄마다 이름표·버전·dmg SHA-256(hex). scripts/update-signing.mjs의 signedMessage와 같아야 한다 */
export const signedMessage = (version: string, sha256Hex: string): Buffer =>
  Buffer.from(`agent-browser-update\nversion=${version}\nsha256=${sha256Hex}\n`);

/** 파일의 SHA-256(스트림으로 읽는다. dmg는 약 120MB) */
async function sha256File(path: string): Promise<Buffer> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest();
}

/**
 * version 버전으로 낸 dmg 파일이 그 서명(base64, signedMessage에 대한 ed25519 서명)과 공개 키에 맞는지. 형식이 틀린 서명·키는 던지지 않고 false
 */
export async function verifyUpdateFile(path: string, version: string, signatureBase64: string, publicKeyPem: string): Promise<boolean> {
  const text = signatureBase64.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return false;
  const signature = Buffer.from(text, 'base64');
  if (signature.length !== SIGNATURE_BYTES) return false;
  let key;
  try { key = createPublicKey(publicKeyPem); } catch { return false; }
  if (key.asymmetricKeyType !== 'ed25519') return false;
  try {
    return verify(null, signedMessage(version, (await sha256File(path)).toString('hex')), key, signature);
  } catch {
    return false;
  }
}
