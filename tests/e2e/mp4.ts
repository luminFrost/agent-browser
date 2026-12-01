// 작업 20261201-recording: 녹화 파일(MP4)의 트랙과 길이를 읽는 시험 도우미(ISO/IEC 14496-12 상자).
// MediaRecorder MP4는 조각(fragment) MP4라 mvhd 길이가 0일 수 있다. 길이는 조각(moof)의 표본 길이로 센다(ADR-0012)

export interface Mp4Track { id: number; handler: string; timescale: number; seconds: number }
export interface Mp4Info { tracks: Mp4Track[]; fragments: number; topBoxes: string[] }

interface Box { type: string; start: number; body: number; end: number }

function boxes(buf: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  let i = from;
  while (i + 8 <= to) {
    let size = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    let body = i + 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(i + 8)); body = i + 16; } else if (size === 0) size = to - i;
    if (size < 8 || i + size > to) throw new Error(`MP4 상자가 깨졌다: ${type} @${i} 크기 ${size}`);
    out.push({ type, start: i, body, end: i + size });
    i += size;
  }
  return out;
}
const child = (buf: Buffer, b: Box, type: string) => boxes(buf, b.body, b.end).find((x) => x.type === type);
const children = (buf: Buffer, b: Box, type: string) => boxes(buf, b.body, b.end).filter((x) => x.type === type);

export function readMp4(buf: Buffer): Mp4Info {
  const top = boxes(buf, 0, buf.length);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) throw new Error(`moov 없음(상자: ${top.map((b) => b.type).join(',')})`);
  const tracks = new Map<number, Mp4Track>();
  const defaultDuration = new Map<number, number>();
  for (const trak of children(buf, moov, 'trak')) {
    const tkhd = child(buf, trak, 'tkhd')!;
    const id = buf.readUInt32BE(tkhd.body + (buf[tkhd.body] === 1 ? 20 : 12));
    const mdia = child(buf, trak, 'mdia')!;
    const mdhd = child(buf, mdia, 'mdhd')!;
    const v1 = buf[mdhd.body] === 1;
    const timescale = buf.readUInt32BE(mdhd.body + (v1 ? 20 : 12));
    const mdhdDuration = v1 ? Number(buf.readBigUInt64BE(mdhd.body + 24)) : buf.readUInt32BE(mdhd.body + 16);
    const hdlr = child(buf, mdia, 'hdlr')!;
    const handler = buf.toString('latin1', hdlr.body + 8, hdlr.body + 12);
    tracks.set(id, { id, handler, timescale, seconds: mdhdDuration / timescale });
  }
  const mvex = child(buf, moov, 'mvex');
  for (const trex of mvex ? children(buf, mvex, 'trex') : []) defaultDuration.set(buf.readUInt32BE(trex.body + 4), buf.readUInt32BE(trex.body + 12));
  // 조각마다 트랙의 끝 시각 = tfdt(조각 시작) + 표본 길이의 합. 가장 늦은 끝을 그 트랙 길이로 본다
  const ends = new Map<number, number>();
  const moofs = top.filter((b) => b.type === 'moof');
  for (const moof of moofs) {
    for (const traf of children(buf, moof, 'traf')) {
      const tfhd = child(buf, traf, 'tfhd')!;
      const tfFlags = buf.readUInt32BE(tfhd.body) & 0xffffff;
      const id = buf.readUInt32BE(tfhd.body + 4);
      let o = tfhd.body + 8;
      if (tfFlags & 0x1) o += 8;
      if (tfFlags & 0x2) o += 4;
      const tfDefault = tfFlags & 0x8 ? buf.readUInt32BE(o) : (defaultDuration.get(id) ?? 0);
      const tfdt = child(buf, traf, 'tfdt');
      let t = tfdt ? (buf[tfdt.body] === 1 ? Number(buf.readBigUInt64BE(tfdt.body + 4)) : buf.readUInt32BE(tfdt.body + 4)) : (ends.get(id) ?? 0);
      for (const trun of children(buf, traf, 'trun')) {
        const flags = buf.readUInt32BE(trun.body) & 0xffffff;
        const count = buf.readUInt32BE(trun.body + 4);
        let p = trun.body + 8;
        if (flags & 0x1) p += 4;
        if (flags & 0x4) p += 4;
        const per = [0x100, 0x200, 0x400, 0x800].filter((f) => flags & f).length * 4;
        for (let k = 0; k < count; k++) {
          t += flags & 0x100 ? buf.readUInt32BE(p) : tfDefault;
          p += per;
        }
      }
      ends.set(id, Math.max(ends.get(id) ?? 0, t));
    }
  }
  for (const [id, end] of ends) {
    const track = tracks.get(id);
    if (track) track.seconds = Math.max(track.seconds, end / track.timescale);
  }
  return { tracks: [...tracks.values()], fragments: moofs.length, topBoxes: top.map((b) => b.type) };
}
