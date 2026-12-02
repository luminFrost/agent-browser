// 작업 20261202-hardening H5: 업데이트 dmg의 서명 확인(ADR-0013)
import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { signatureAssetName, signedMessage, verifyUpdateFile, UPDATE_PUBLIC_KEY_PEM } from './updateSignature';
import { dmgAssetName } from './update';

const keys = () => generateKeyPairSync('ed25519');
const pem = (k: ReturnType<typeof keys>) => k.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const VERSION = '9.9.9';
/** 손으로 만든 서명: 버전과 dmg SHA-256(hex)을 적은 글에 ed25519로 서명하고 base64로 쓴다(옛 dmg를 새 버전 이름으로 다시 올리는 것을 막는다) */
const signBytes = (bytes: Buffer, k: ReturnType<typeof keys>, version = VERSION) =>
  sign(null, Buffer.from(`agent-browser-update\nversion=${version}\nsha256=${createHash('sha256').update(bytes).digest('hex')}\n`), k.privateKey).toString('base64');
const file = (bytes: Buffer) => { const p = join(mkdtempSync(join(tmpdir(), 'ab-sig-')), 'u.dmg'); writeFileSync(p, bytes); return p; };
const DMG = Buffer.from('fake dmg bytes for signing '.repeat(1000));

describe('업데이트 서명 확인 (H5)', () => {
  it('맞는 키로 서명한 dmg는 통과한다', async () => {
    const k = keys();
    expect(await verifyUpdateFile(file(DMG), VERSION, signBytes(DMG, k), pem(k))).toBe(true);
  });

  it('서명 끝의 줄바꿈·공백은 무시한다(서명 파일을 편집기로 열었다 저장해도 된다)', async () => {
    const k = keys();
    expect(await verifyUpdateFile(file(DMG), VERSION, `${signBytes(DMG, k)}\n`, pem(k))).toBe(true);
  });

  it('dmg가 1바이트라도 바뀌면 거부한다', async () => {
    const k = keys();
    const sig = signBytes(DMG, k);
    const changed = Buffer.from(DMG); changed[100] ^= 1;
    expect(await verifyUpdateFile(file(changed), VERSION, sig, pem(k))).toBe(false);
  });

  it('다른 키로 서명했으면 거부한다(GitHub 계정이 털려 가짜 dmg와 서명을 함께 올린 경우)', async () => {
    const mine = keys(); const attacker = keys();
    expect(await verifyUpdateFile(file(DMG), VERSION, signBytes(DMG, attacker), pem(mine))).toBe(false);
  });

  it('옛 버전에 정상 서명한 dmg를 새 버전 이름으로 다시 올리면 거부한다(계정이 털려 옛 버전으로 되돌리기)', async () => {
    const k = keys();
    const oldSig = signBytes(DMG, k, '0.3.0');
    expect(await verifyUpdateFile(file(DMG), '0.3.0', oldSig, pem(k))).toBe(true); // 전제: 그 버전으로는 맞는 서명
    expect(await verifyUpdateFile(file(DMG), VERSION, oldSig, pem(k))).toBe(false);
  });

  it('서명하는 글은 버전과 dmg SHA-256(hex)을 줄마다 적은 것이다', () => {
    expect(signedMessage('1.2.3', 'ab'.repeat(32)).toString()).toBe(`agent-browser-update\nversion=1.2.3\nsha256=${'ab'.repeat(32)}\n`);
  });

  it('서명이 비었거나 깨졌거나 길이가 틀리면 던지지 않고 거부한다', async () => {
    const k = keys();
    for (const bad of ['', 'not base64 !!', Buffer.alloc(10).toString('base64'), Buffer.alloc(64).toString('base64')]) {
      expect(await verifyUpdateFile(file(DMG), VERSION, bad, pem(k))).toBe(false);
    }
  });

  it('공개 키가 깨졌으면 던지지 않고 거부한다', async () => {
    const k = keys();
    expect(await verifyUpdateFile(file(DMG), VERSION, signBytes(DMG, k), 'not a key')).toBe(false);
  });

  it('서명 자산 이름은 dmg 이름 + .sig 이고 GitHub이 그대로 받는 문자만 쓴다', () => {
    expect(signatureAssetName('1.2.3')).toBe(`${dmgAssetName('1.2.3')}.sig`);
    expect(signatureAssetName('1.2.3')).toMatch(/^[0-9A-Za-z._-]+$/);
  });

  it('앱에 넣은 공개 키는 ed25519 공개 키다(비밀 키가 아니다)', () => {
    expect(UPDATE_PUBLIC_KEY_PEM).toMatch(/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n?$/);
    expect(UPDATE_PUBLIC_KEY_PEM).not.toMatch(/PRIVATE/);
    expect(createPublicKey(UPDATE_PUBLIC_KEY_PEM).asymmetricKeyType).toBe('ed25519');
  });
});
