// 작업 20261202-hardening H5·H6: 릴리스하는 Mac에서 쓰는 업데이트 서명 스크립트(scripts/update-signing.mjs, ADR-0013)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyUpdateFile } from '../src/browser/updateSignature';

const SCRIPT = resolve(__dirname, 'update-signing.mjs');
const run = (args: string[]) => execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const runFails = (args: string[]): string => {
  try { run(args); } catch (e) { return String((e as { stderr?: string }).stderr ?? e); }
  throw new Error('실패해야 하는데 성공했다');
};

describe('업데이트 서명 스크립트', () => {
  it('keygen: 비밀 키를 0600으로 쓰고 공개 키(PEM)를 출력한다', () => {
    const key = join(mkdtempSync(join(tmpdir(), 'ab-key-')), 'nested', 'k.pem');
    const out = run(['keygen', '--key', key]);
    expect(statSync(key).mode & 0o777).toBe(0o600);
    expect(readFileSync(key, 'utf8')).toContain('PRIVATE KEY');
    expect(out).toMatch(/-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----/);
    expect(out).not.toContain('PRIVATE');
  });

  it('keygen: 이미 키가 있으면 덮어쓰지 않고 실패한다(쓰던 키를 잃으면 이미 깐 앱이 업데이트를 못 받는다)', () => {
    const key = join(mkdtempSync(join(tmpdir(), 'ab-key-')), 'k.pem');
    run(['keygen', '--key', key]);
    const before = readFileSync(key, 'utf8');
    expect(runFails(['keygen', '--key', key])).toContain('이미 있다');
    expect(readFileSync(key, 'utf8')).toBe(before);
  });

  it('sign: <dmg>.sig를 쓰고, 그 서명은 앱의 확인 함수와 그 공개 키로 통과한다. 바뀐 dmg는 통과하지 못한다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-sign-'));
    const key = join(dir, 'k.pem');
    const pub = run(['keygen', '--key', key]).match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----\n/)![0];
    const dmg = join(dir, 'Agent-Browser-9.9.9-arm64.dmg');
    writeFileSync(dmg, Buffer.from('dmg body '.repeat(5000)));
    run(['sign', dmg, '--key', key, '--sha256', sha256(dmg)]);
    expect(existsSync(`${dmg}.sig`)).toBe(true);
    const sig = readFileSync(`${dmg}.sig`, 'utf8');
    expect(await verifyUpdateFile(dmg, '9.9.9', sig, pub)).toBe(true);
    expect(await verifyUpdateFile(dmg, '9.9.8', sig, pub)).toBe(false); // 버전이 묶여 있다
    writeFileSync(dmg, Buffer.from('dmg body '.repeat(5000) + 'x'));
    expect(await verifyUpdateFile(dmg, '9.9.9', sig, pub)).toBe(false);
  });

  it('sign: dmg 이름에서 버전을 읽지 못하면 실패하고 서명 파일을 만들지 않는다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-sign-'));
    const key = join(dir, 'k.pem');
    run(['keygen', '--key', key]);
    const dmg = join(dir, 'renamed.dmg');
    writeFileSync(dmg, 'x');
    expect(runFails(['sign', dmg, '--key', key, '--sha256', sha256(dmg)])).toContain('버전');
    expect(existsSync(`${dmg}.sig`)).toBe(false);
  });

  it('sign: 키 파일이 없으면 실패하고 서명 파일을 만들지 않는다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-sign-'));
    const dmg = join(dir, 'Agent-Browser-1.0.0-arm64.dmg');
    writeFileSync(dmg, 'x');
    expect(runFails(['sign', dmg, '--key', join(dir, 'none.pem'), '--sha256', sha256(dmg)])).toContain('키');
    expect(existsSync(`${dmg}.sig`)).toBe(false);
  });

  it('sign: CI가 남긴 지문(--sha256)이 없거나 받은 dmg와 다르면 서명하지 않는다(서명 전 바꿔치기)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-sign-'));
    const key = join(dir, 'k.pem');
    run(['keygen', '--key', key]);
    const dmg = join(dir, 'Agent-Browser-9.9.9-arm64.dmg');
    writeFileSync(dmg, 'swapped dmg');
    expect(runFails(['sign', dmg, '--key', key])).toContain('--sha256');
    expect(runFails(['sign', dmg, '--key', key, '--sha256', 'ab'.repeat(32)])).toContain('지문이 다르다');
    expect(existsSync(`${dmg}.sig`)).toBe(false);
    run(['sign', dmg, '--key', key, '--sha256', sha256(dmg).toUpperCase()]); // 대문자로 붙여 넣어도 된다
    expect(existsSync(`${dmg}.sig`)).toBe(true);
  });

  it('pubkey: 비밀 키에서 공개 키만 다시 출력한다', () => {
    const key = join(mkdtempSync(join(tmpdir(), 'ab-key-')), 'k.pem');
    const first = run(['keygen', '--key', key]);
    const again = run(['pubkey', '--key', key]);
    expect(again.trim()).toBe(first.match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/)![0]);
  });
});
