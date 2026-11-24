/**
 * A small radix-2 FFT and FFT-based cross-correlation for audio sync
 * (services/multitrack/syncMath.ts). Plain typed arrays, no dependencies.
 */

export const nextPow2 = (n: number): number => { let p = 1; while (p < n) p <<= 1; return p; };

/** In-place complex FFT of length re.length (a power of two). `inverse` scales by 1/n. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/**
 * c[k] = sum_t a[t + k] * b[t] for every lag k in [-(b.length - 1), a.length - 1],
 * returned with `zero` = the index of lag 0. A peak at lag L means a(t) ~ b(t - L):
 * what b holds at its time 0 appears in a at time L.
 *
 * `phat` whitens the cross-spectrum (GCC-PHAT): every frequency counts the
 * same, which gives a sharp peak that survives different microphones, gain,
 * EQ and room sound. `phatEps` keeps near-silent bands from being blown up.
 */
export function xcorr(a: ArrayLike<number>, b: ArrayLike<number>, opts: { phat?: boolean } = {}): { c: Float64Array; zero: number } {
  const n = nextPow2(a.length + b.length);
  const ar = new Float64Array(n); const ai = new Float64Array(n);
  const br = new Float64Array(n); const bi = new Float64Array(n);
  for (let i = 0; i < a.length; i++) ar[i] = a[i];
  for (let i = 0; i < b.length; i++) br[i] = b[i];
  fft(ar, ai);
  fft(br, bi);
  let meanMag = 0;
  for (let i = 0; i < n; i++) {
    // A * conj(B)
    const r = ar[i] * br[i] + ai[i] * bi[i];
    const m = ai[i] * br[i] - ar[i] * bi[i];
    ar[i] = r; ai[i] = m;
    if (opts.phat) meanMag += Math.hypot(r, m);
  }
  if (opts.phat) {
    const eps = (meanMag / n) * 1e-2 + 1e-20;
    for (let i = 0; i < n; i++) { const mag = Math.hypot(ar[i], ai[i]) + eps; ar[i] /= mag; ai[i] /= mag; }
  }
  fft(ar, ai, true);
  const len = a.length + b.length - 1;
  const zero = b.length - 1;
  const c = new Float64Array(len);
  for (let k = -(b.length - 1); k < a.length; k++) c[k + zero] = ar[(k + n) % n];
  return { c, zero };
}

/** Sub-sample position of a peak at index i, by a parabola through it and its neighbours. */
export function parabolicPeak(c: ArrayLike<number>, i: number): number {
  if (i <= 0 || i >= c.length - 1) return i;
  const l = c[i - 1]; const m = c[i]; const r = c[i + 1];
  const d = l - 2 * m + r;
  return d === 0 ? i : i + (0.5 * (l - r)) / d;
}
