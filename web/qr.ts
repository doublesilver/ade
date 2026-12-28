// 주소 하나를 QR 로 그린다(ISO/IEC 18004). 바이트 방식, 복원력 M, 9판까지(180바이트)만 안다.
/** 판마다: 묶음의 복원 글자 수, 묶음별 자료 글자 수, 맞춤 무늬 자리 */
const SPEC: [number, number[], number[]][] = [
  [10, [16], []], [16, [28], [6, 18]], [26, [44], [6, 22]], [18, [32, 32], [6, 26]], [24, [43, 43], [6, 30]], [16, [27, 27, 27, 27], [6, 34]],
  [18, [31, 31, 31, 31], [6, 22, 38]], [22, [38, 38, 39, 39], [6, 24, 42]], [22, [36, 36, 36, 37, 37], [6, 26, 46]],
];
const EXP: number[] = [], LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
/** 리드-솔로몬 복원 글자 */
function mend(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) gen = [...gen, 0].map((g, j) => g ^ (j ? mul(gen[j - 1], EXP[i]) : 0));
  const rest = [...data, ...Array<number>(n).fill(0)];
  data.forEach((_, i) => { const f = rest[i]; gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); }); });
  return rest.slice(-n);
}
/** 값 뒤에 나머지(BCH)를 붙인다 */
const bch = (v: number, poly: number, n: number) => { let r = v << n; for (let i = 31 - Math.clz32(r); i >= n; i--) if (r >> i & 1) r ^= poly << (i - n); return v << n | r; };
const MASK: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => (r * c) % 2 + (r * c) % 3 === 0, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0,
];
/** 읽기 나쁜 정도: 같은 색이 길게 이어짐, 네모 덩어리, 찾기 무늬를 닮은 줄, 한쪽 색에 치우침 */
function ugly(m: boolean[][]): number {
  let n = 0, dark = 0;
  for (const lines of [m, m[0].map((_, c) => m.map((r) => r[c]))]) for (const l of lines) {
    const s = l.map(Number).join('');
    for (const run of s.match(/0{5,}|1{5,}/g) ?? []) n += run.length - 2;
    n += 40 * (s.match(/(?=10111010000|00001011101)/g) ?? []).length;
  }
  m.forEach((r, y) => r.forEach((v, x) => { dark += Number(v); if (y && x && v === m[y - 1][x] && v === r[x - 1] && v === m[y - 1][x - 1]) n += 3; }));
  return n + 10 * Math.floor(Math.abs(dark / m.length ** 2 - .5) * 20);
}

export function qr(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)], v = SPEC.findIndex(([, blocks]) => blocks.reduce((a, b) => a + b) >= bytes.length + 2) + 1;
  if (!v) throw new Error('QR 에 담기에 주소가 너무 깁니다');
  const [ec, blocks, align] = SPEC[v - 1], room = blocks.reduce((a, b) => a + b), size = 17 + 4 * v;
  // 방식 4비트, 길이 8비트, 자료, 끝맺음 4비트. 남는 자리는 정해진 두 글자로 채운다
  const nibbles = [4, bytes.length >> 4, bytes.length & 15, ...bytes.flatMap((b) => [b >> 4, b & 15]), 0], data: number[] = [];
  for (let i = 0; i < nibbles.length; i += 2) data.push(nibbles[i] << 4 | nibbles[i + 1]);
  for (let i = 0; data.length < room; i++) data.push(i % 2 ? 0x11 : 0xec);
  let at = 0;
  const parts = blocks.map((n) => data.slice(at, (at += n))), ecs = parts.map((p) => mend(p, ec)), mix = (all: number[][]) => Array.from({ length: Math.max(...all.map((a) => a.length)) }, (_, i) => all.flatMap((a) => (i < a.length ? [a[i]] : []))).flat();
  const bits = [...mix(parts), ...mix(ecs)].flatMap((b) => Array.from({ length: 8 }, (_, i) => !!(b >> (7 - i) & 1)));

  const grid: (boolean | null)[][] = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  const box = (r: number, c: number, reach: number, on: (d: number) => boolean) => { for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) if (grid[r + y]?.[c + x] !== undefined) grid[r + y][c + x] = on(Math.max(Math.abs(y), Math.abs(x))); };
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]]) box(r, c, 4, (d) => d !== 2 && d !== 4);
  for (const r of align) for (const c of align) if (grid[r][c] === null) box(r, c, 2, (d) => d !== 1);
  for (let i = 8; i < size - 8; i++) grid[6][i] = grid[i][6] = i % 2 === 0;
  const info = (mask: number, g: (boolean | null)[][]) => {
    const f = bch(mask, 0x537, 10) ^ 0x5412, bit = (i: number) => !!(f >> i & 1); // 복원력 M 의 표시는 00 이다
    for (let i = 0; i < 15; i++) {
      g[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = bit(i);
      g[8][i < 8 ? size - 1 - i : i < 9 ? 7 : 14 - i] = bit(i);
    }
    g[size - 8][8] = true;
    if (v >= 7) for (let i = 0, x = bch(v, 0x1f25, 12); i < 18; i++) g[Math.floor(i / 3)][size - 11 + i % 3] = g[size - 11 + i % 3][Math.floor(i / 3)] = !!(x >> i & 1);
  };
  info(0, grid);
  const free = grid.map((r) => r.map((x) => x === null));
  // 오른쪽 아래부터 두 칸씩 지그재그로 채운다. 세로 맞춤줄(6)은 건너뛴다
  for (let c = size - 1, up = true, i = 0; c > 0; c -= 2, up = !up) { if (c === 6) c--; for (let k = 0; k < size; k++) for (const x of [c, c - 1]) { const r = up ? size - 1 - k : k; if (free[r][x]) grid[r][x] = bits[i++] ?? false; } }
  return MASK.map((f, n) => { const g = grid.map((r, y) => r.map((x, z) => (free[y][z] ? x !== f(y, z) : x))); info(n, g); return g as boolean[][]; }).reduce((a, b) => (ugly(b) < ugly(a) ? b : a));
}
/** 둘레에 네 칸을 비운다. 어두운 화면에서도 읽히게 바탕을 늘 희게 둔다 */
export function qrSvg(text: string): SVGSVGElement {
  const m = qr(text), n = m.length + 8, make = (tag: string, props: Record<string, string>) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); return e; };
  const svg = make('svg', { viewBox: `0 0 ${n} ${n}`, class: 'qr', role: 'img', 'aria-label': '폰으로 찍을 QR', 'shape-rendering': 'crispEdges' }) as SVGSVGElement;
  svg.append(make('path', { fill: '#fff', d: `M0 0h${n}v${n}H0z` }), make('path', { fill: '#000', d: m.flatMap((r, y) => r.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('') }));
  return svg;
}
