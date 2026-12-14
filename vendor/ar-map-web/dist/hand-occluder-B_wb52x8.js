// ../../prototypes/visual-tracking/src/hand-occluder.ts
var e = {
	minShare: .004,
	probes: 20,
	nearM: 1.3,
	handGuessM: .45,
	maskTtlMs: 450,
	depthTtlMs: 600
};
function t(t, n, r, i = {}) {
	let a = i.minShare ?? e.minShare, o = i.probes ?? e.probes, s = new Uint8Array(n * r), c = [], l = [], u = Math.max(4, Math.round(n * r * a));
	for (let e = 0; e < n * r; e++) {
		if (!t[e] || s[e]) continue;
		let i = [], a = !1;
		for (s[e] = 1, l.push(e); l.length;) {
			let e = l.pop();
			i.push(e);
			let o = e % n, c = (e - o) / n;
			(c === r - 1 || o === 0 || o === n - 1) && (a = !0), o > 0 && t[e - 1] && !s[e - 1] && (s[e - 1] = 1, l.push(e - 1)), o < n - 1 && t[e + 1] && !s[e + 1] && (s[e + 1] = 1, l.push(e + 1)), c > 0 && t[e - n] && !s[e - n] && (s[e - n] = 1, l.push(e - n)), c < r - 1 && t[e + n] && !s[e + n] && (s[e + n] = 1, l.push(e + n));
		}
		if (i.length < u) continue;
		let d = Math.max(1, Math.floor(i.length / o)), f = [];
		for (let e = Math.floor(d / 2); e < i.length && f.length < o; e += d) f.push(i[e]);
		c.push({
			cells: i,
			fromEdge: a,
			probes: f
		});
	}
	return c.sort((e, t) => t.cells.length - e.cells.length);
}
function n(e, t, n, r) {
	return e.map((e) => {
		let i = [];
		for (let a of e.probes) {
			let e = a % t, o = (a - e) / t, s = 0;
			try {
				s = r((e + .5) / t, (o + .5) / n);
			} catch {
				s = 0;
			}
			s > .05 && Number.isFinite(s) && i.push(s);
		}
		return i.length < 3 ? NaN : (i.sort((e, t) => e - t), i[Math.floor(i.length / 2)]);
	});
}
function r(t, n, r = {}) {
	let i = r.nearM ?? e.nearM, a = r.handGuessM ?? e.handGuessM;
	if (!n) return {
		keep: t.filter((e) => e.fromEdge),
		distanceM: a
	};
	let o = [], s = 0;
	return t.forEach((e, t) => {
		let r = n[t];
		Number.isNaN(r) ? e.fromEdge && (o.push(e), s = Math.max(s, a)) : r > .08 && r < i && (o.push(e), s = Math.max(s, r));
	}), {
		keep: o,
		distanceM: s || a
	};
}
function i(e, t, n, r = 1) {
	let i = new Uint8Array(t * n);
	for (let a of e) for (let e of a.cells) {
		let a = e % t, o = (e - a) / t;
		for (let e = -r; e <= r; e++) {
			let s = o + e;
			if (!(s < 0 || s >= n)) for (let e = -r; e <= r; e++) {
				let n = a + e;
				n >= 0 && n < t && (i[s * t + n] = 255);
			}
		}
	}
	return i;
}
function a(e, t = [
	"person",
	"cat",
	"dog"
]) {
	let n = new Set(t.map((e) => e.toLowerCase())), r = e.map((e) => e.toLowerCase());
	return r.some((e) => n.has(e)) ? r.map((e) => n.has(e)) : r.map((e, t) => t !== 0);
}
function o(e, t) {
	let n = new Uint8Array(e.length);
	for (let r = 0; r < n.length; r++) n[r] = +!!t[e[r]];
	return n;
}
function s(e, t, n, r = .05, i = 1.4) {
	let a = Math.max(e, r * 1.5);
	return {
		distanceM: a,
		widthM: 2 * a * t * i,
		heightM: 2 * a * n * i
	};
}
var c = class {
	o;
	blobs = [];
	w = 0;
	h = 0;
	maskAt = -1e400;
	depthAt = -1e400;
	depths = null;
	frame = null;
	latency = 0;
	intervalMs = 0;
	constructor(t = {}) {
		this.o = {
			...e,
			...t
		};
	}
	pushMask(e, n, r, i, a, o) {
		this.blobs = t(e, n, r, this.o), this.w = n, this.h = r, this.maskAt = i, this.depths = null, a !== void 0 && (this.latency = Math.max(0, i - a)), o !== void 0 && (this.intervalMs = o), this.frame = i - this.depthAt > this.o.depthTtlMs ? this.build(null) : null;
	}
	clear() {
		this.blobs = [], this.frame = null;
	}
	pushDepth(e, t) {
		this.depthAt = t, !this.depths && this.blobs.length && (this.depths = n(this.blobs, this.w, this.h, e), this.frame = this.build(this.depths));
	}
	current(e) {
		if (!this.frame) return null;
		let t = Math.max(this.o.maskTtlMs, this.intervalMs + 2 * this.latency);
		return e - this.maskAt > t ? null : this.frame;
	}
	build(e) {
		let { keep: t, distanceM: n } = r(this.blobs, e, this.o);
		return t.length ? {
			mask: i(t, this.w, this.h),
			w: this.w,
			h: this.h,
			distanceM: n,
			blobs: t.length
		} : null;
	}
};
export { t as a, r as c, a as i, n, s as o, o as r, i as s, c as t };

