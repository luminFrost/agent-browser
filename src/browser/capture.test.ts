// 작업 20261201-capture (docs/spec-capture.md) C1·C4: 캡처 파일 이름과 덮어쓰지 않는 저장
import { chmodSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureFileName, captureNotice, saveCapture } from './capture';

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
  it('다운로드 폴더가 아직 없으면 만들고 저장한다(파일 다운로드와 같이, 검토 지적)', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'cap-')), 'Downloads', 'new');
    const path = await saveCapture(dir, png('a'), AT);
    expect(readFileSync(path, 'utf8')).toBe('a');
  });
  it('폴더를 만들 수도 쓸 수도 없으면 오류를 던진다(EEXIST가 아닌 오류는 다른 이름으로 다시 하지 않는다)', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cap-')), 'not-a-dir');
    writeFileSync(file, 'x');
    await expect(saveCapture(join(file, 'sub'), png('a'), AT)).rejects.toThrow(/ENOTDIR/);
  });
  it('쓰기가 EEXIST 아닌 오류면 다음 번호로 다시 하지 않고 바로 던진다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cap-'));
    // 첫 이름 자리에 폴더가 있으면 그 이름은 EEXIST, 그래서 " (2)"로 간다. " (2)" 자리를 읽기 전용 폴더 아래 파일로 막을 수는 없으니
    // 폴더 자체를 읽기 전용으로 해 쓰기가 EACCES가 되게 한다
    chmodSync(dir, 0o555);
    try {
      const err = await saveCapture(dir, png('a'), AT).then(() => undefined, (e: NodeJS.ErrnoException) => e);
      expect(err?.code).toMatch(/EACCES|EPERM/);
      // 다른 이름으로 다시 하지 않았다: 오류가 첫 이름(번호 없음)에서 났다
      expect(err?.path).toBe(join(dir, captureFileName(AT)));
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      chmodSync(dir, 0o755);
    }
  });
});

describe('캡처 결과 알림 (C1·C5, 검토 지적: 클립보드 실패도 알린다)', () => {
  it('저장·복사 성공', () => {
    expect(captureNotice({ path: '/d/Agent Browser 캡처 a.png' }, true)).toBe('캡처를 저장했습니다: Agent Browser 캡처 a.png');
  });
  it('저장 실패면 이유(오류 코드)', () => {
    expect(captureNotice({ error: Object.assign(new Error('x'), { code: 'EACCES' }) }, true)).toBe('캡처를 저장하지 못했습니다: EACCES');
  });
  it('클립보드 복사 실패면 덧붙인다(저장 성공·실패 모두)', () => {
    expect(captureNotice({ path: '/d/a.png' }, false)).toBe('캡처를 저장했습니다: a.png (클립보드 복사 실패)');
    expect(captureNotice({ error: Object.assign(new Error('x'), { code: 'EACCES' }) }, false)).toBe('캡처를 저장하지 못했습니다: EACCES (클립보드 복사 실패)');
  });
});
