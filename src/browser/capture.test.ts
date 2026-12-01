// 작업 20261201-capture (docs/spec-capture.md) C1·C4: 캡처 파일 이름과 덮어쓰지 않는 저장
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureFileName, saveCapture } from './capture';

const AT = new Date(2026, 11, 1, 9, 5, 3); // 지역 시각 2026-12-01 09:05:03
const png = (s: string) => Buffer.from(s);

describe('캡처 파일 이름 (C1)', () => {
  it('지역 시각으로 "Agent Browser 캡처 YYYY-MM-DD HH.MM.SS.png"', () => {
    expect(captureFileName(AT)).toBe('Agent Browser 캡처 2026-12-01 09.05.03.png');
  });
  it('n이 2 이상이면 " (n)"을 붙인다', () => {
    expect(captureFileName(AT, 2)).toBe('Agent Browser 캡처 2026-12-01 09.05.03 (2).png');
  });
});

describe('덮어쓰지 않는 저장 (C4)', () => {
  it('같은 초에 세 번 저장해도 파일 세 개가 다른 이름으로 남고 내용이 그대로다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cap-'));
    const paths = [await saveCapture(dir, png('one'), AT), await saveCapture(dir, png('two'), AT), await saveCapture(dir, png('three'), AT)];
    expect(paths.map((p) => p.slice(dir.length + 1))).toEqual([
      'Agent Browser 캡처 2026-12-01 09.05.03.png',
      'Agent Browser 캡처 2026-12-01 09.05.03 (2).png',
      'Agent Browser 캡처 2026-12-01 09.05.03 (3).png',
    ]);
    expect(paths.map((p) => readFileSync(p, 'utf8'))).toEqual(['one', 'two', 'three']);
    expect(readdirSync(dir)).toHaveLength(3);
  });
  it('동시에 저장해도(같은 초) 덮어쓰지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cap-'));
    const paths = await Promise.all(['a', 'b', 'c', 'd'].map((s) => saveCapture(dir, png(s), AT)));
    expect(new Set(paths).size).toBe(4);
    expect(paths.map((p) => readFileSync(p, 'utf8')).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
  it('폴더에 쓸 수 없으면 오류를 던진다(EEXIST가 아닌 오류는 다른 이름으로 다시 하지 않는다)', async () => {
    await expect(saveCapture(join(tmpdir(), 'no-such-dir-cap', 'x'), png('a'), AT)).rejects.toThrow(/ENOENT/);
  });
});
