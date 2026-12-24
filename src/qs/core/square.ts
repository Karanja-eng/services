import { DEFAULT_ROUNDING, type LineContent, type Rounding } from './types';

/** Round half away from zero, tolerating binary float error (1.005 -> 1.01). */
export function round(x: number, dp: number): number {
  const p = 10 ** dp;
  return (Math.sign(x) * Math.round(Math.abs(x) * p * (1 + Number.EPSILON))) / p;
}

/** Recursive-descent parser: + - * / ( ) unary sign, numbers and waste names. */
export function evaluate(src: string, wastes: Record<string, string> = {}, open: string[] = []): number {
  if (src.length > 200 || open.length > 20) throw new Error('Expression too long or too deep');
  const tokens = src.match(/\d+(\.\d*)?|\.\d+|[A-Za-z_]\w*|\S/g) ?? [];
  let i = 0;
  const fail = (why: string): never => {
    throw new Error(`${why} in "${src}"`);
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product();
    return v;
  };
  const product = (): number => {
    let v = atom();
    while (tokens[i] === '*' || tokens[i] === '/') v = tokens[i++] === '*' ? v * atom() : v / atom();
    return v;
  };
  const atom = (): number => {
    const t = tokens[i++] ?? fail('Unexpected end');
    if (t === '-') return -atom();
    if (t === '+') return atom();
    if (t === '(') {
      const v = sum();
      return tokens[i++] === ')' ? v : fail('Missing ")"');
    }
    if (/^\.?\d/.test(t)) return Number(t);
    if (!/^[A-Za-z_]/.test(t)) return fail(`Unexpected "${t}"`);
    if (!Object.prototype.hasOwnProperty.call(wastes, t)) return fail(`Unknown name "${t}"`);
    if (open.includes(t)) return fail(`Circular reference "${t}"`);
    return evaluate(wastes[t]!, wastes, [...open, t]);
  };
  const result = sum();
  if (i < tokens.length) fail(`Unexpected "${tokens[i]}"`);
  if (!Number.isFinite(result)) fail('Non-finite result');
  return result;
}

const nonNegative = (n: number, what: string): number => {
  if (!Number.isFinite(n) || n < 0) throw new Error(`${what} must be a non-negative number; use Ddt to deduct`);
  return n;
};

export const timesingProduct = (timesing: LineContent['timesing']): number =>
  timesing.reduce<number>((acc, f) => {
    const parts = Array.isArray(f) ? f : [f];
    if (!parts.length) throw new Error('Empty timesing factor');
    return acc * parts.reduce((s, n) => s + nonNegative(n, 'Timesing'), 0);
  }, 1);

/** The Squaring column: always positive; Ddt is applied when abstracting. */
export function square(line: LineContent, wastes: Record<string, string>, r: Rounding = DEFAULT_ROUNDING): number {
  if (line.dims.length > 3) throw new Error('At most 3 dimensions');
  const product = line.dims.reduce<number>((acc, d) => {
    const value = typeof d === 'number' ? d : evaluate(d, wastes);
    return acc * round(nonNegative(value, 'Dimension'), r.dimension);
  }, timesingProduct(line.timesing));
  return round(product, r.squaring);
}
