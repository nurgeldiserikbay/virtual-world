// ../../prototypes/visual-tracking/src/geometry.ts
var e = (e, t) => [
	e[0] + t[0],
	e[1] + t[1],
	e[2] + t[2]
], t = (e, t) => [
	e[0] - t[0],
	e[1] - t[1],
	e[2] - t[2]
], n = (e, t) => [
	e[0] * t,
	e[1] * t,
	e[2] * t
], r = (e, t) => e[0] * t[0] + e[1] * t[1] + e[2] * t[2], i = (e, t) => [
	e[1] * t[2] - e[2] * t[1],
	e[2] * t[0] - e[0] * t[2],
	e[0] * t[1] - e[1] * t[0]
], a = (e) => Math.hypot(e[0], e[1], e[2]), o = (e) => n(e, 1 / a(e));
function s(e, t) {
	let n = Array(9);
	for (let r = 0; r < 3; r++) for (let i = 0; i < 3; i++) n[r * 3 + i] = e[r * 3] * t[i] + e[r * 3 + 1] * t[3 + i] + e[r * 3 + 2] * t[6 + i];
	return n;
}
var c = (e, t) => [
	e[0] * t[0] + e[1] * t[1] + e[2] * t[2],
	e[3] * t[0] + e[4] * t[1] + e[5] * t[2],
	e[6] * t[0] + e[7] * t[1] + e[8] * t[2]
], l = (e) => [
	e[0],
	e[3],
	e[6],
	e[1],
	e[4],
	e[7],
	e[2],
	e[5],
	e[8]
], u = (t, n) => e(c(t.R, n), t.t), d = (t, n) => ({
	R: s(t.R, n.R),
	t: e(c(t.R, n.t), t.t)
});
function f(e) {
	let t = l(e.R);
	return {
		R: t,
		t: n(c(t, e.t), -1)
	};
}
var p = (e) => n(c(l(e.R), e.t), -1);
// ../../prototypes/visual-tracking/src/light-sh.ts
function m(e) {
	let [t, n, r] = e;
	return [
		.282095,
		.488603 * n,
		.488603 * r,
		.488603 * t,
		1.092548 * t * n,
		1.092548 * n * r,
		.315392 * (3 * r * r - 1),
		1.092548 * t * r,
		.546274 * (t * t - n * n)
	];
}
function h(e, t) {
	let n = t.filter((e) => !!e), r = n.length ? [
		0,
		1,
		2
	].map((e) => n.reduce((t, n) => t + n[e], 0) / n.length) : [
		0,
		0,
		0
	], i = Array.from({ length: 9 }, () => [
		0,
		0,
		0
	]), a = 4 * Math.PI / e.length;
	return e.forEach((e, n) => {
		let o = t[n] ?? r, s = m(e);
		for (let e = 0; e < 9; e++) for (let t = 0; t < 3; t++) i[e][t] += a * o[t] * s[e];
	}), i;
}
function g(e, t) {
	let n = m(t), r = [
		0,
		0,
		0
	];
	for (let t = 0; t < 9; t++) for (let i = 0; i < 3; i++) r[i] += e[t][i] * n[t];
	return r;
}
var _ = [
	Math.PI,
	2 * Math.PI / 3,
	2 * Math.PI / 3,
	2 * Math.PI / 3,
	Math.PI / 4,
	Math.PI / 4,
	Math.PI / 4,
	Math.PI / 4,
	Math.PI / 4
];
function v(e) {
	return e.map((e, t) => e.map((e) => e * _[t]));
}
function y(e) {
	let t = [
		1,
		1,
		-1,
		1,
		1,
		-1,
		1,
		-1,
		1
	];
	return e.map((e, n) => e.map((e) => e * t[n]));
}
// ../../prototypes/visual-tracking/src/light-estimate.ts
var b = (() => {
	let e = [], t = Math.PI * (3 - Math.sqrt(5));
	for (let n = 0; n < 32; n++) {
		let r = 1 - 2 * (n + .5) / 32, i = Math.sqrt(1 - r * r);
		e.push([
			Math.cos(t * n) * i,
			r,
			Math.sin(t * n) * i
		]);
	}
	return e;
})(), x = (e) => e <= .04045 ? e / 12.92 : ((e + .055) / 1.055) ** 2.4, S = class {
	o;
	amb = {
		r: 0,
		g: 0,
		b: 0,
		l: 0,
		set: !1
	};
	dirL = new Float64Array(b.length);
	dirW = new Float64Array(b.length);
	dirPeak = new Float64Array(b.length);
	lastMs = -1e400;
	frames = 0;
	constructor(e = {}) {
		this.o = {
			cols: 8,
			rows: 6,
			ambientTauMs: 500,
			directionTauMs: 6e4,
			tint: .45,
			minContrast: 1.6,
			...e
		};
	}
	push(e, t, n, r, i, a = 65) {
		let { cols: o, rows: s } = this.o, u = new Float64Array(o * s), d = new Float64Array(o * s), f = new Float64Array(o * s), p = new Float64Array(o * s), m = Math.max(1, Math.floor(Math.sqrt(t * n / 5e3)));
		for (let r = 0; r < n; r += m) {
			let i = Math.min(s - 1, Math.floor(r * s / n)) * o;
			for (let n = 0; n < t; n += m) {
				let a = i + Math.min(o - 1, Math.floor(n * o / t)), s = 4 * (r * t + n);
				u[a] = u[a] + x(e[s] / 255), d[a] = d[a] + x(e[s + 1] / 255), f[a] = f[a] + x(e[s + 2] / 255), p[a] = p[a] + 1;
			}
		}
		let h = 0, g = 0, _ = 0, v = 0;
		for (let e = 0; e < p.length; e++) h += u[e], g += d[e], _ += f[e], v += p[e];
		if (!v) return;
		h /= v, g /= v, _ /= v;
		let y = .2126 * h + .7152 * g + .0722 * _, S = Number.isFinite(this.lastMs) ? Math.max(0, r - this.lastMs) : 1e400, C = this.amb.set ? 1 - Math.exp(-S / this.o.ambientTauMs) : 1;
		if (this.amb = {
			r: this.amb.r + C * (h - this.amb.r),
			g: this.amb.g + C * (g - this.amb.g),
			b: this.amb.b + C * (_ - this.amb.b),
			l: this.amb.l + C * (y - this.amb.l),
			set: !0
		}, i) {
			if (Number.isFinite(S)) {
				let e = Math.exp(-S / this.o.directionTauMs);
				for (let t = 0; t < b.length; t++) this.dirL[t] = this.dirL[t] * e, this.dirW[t] = this.dirW[t] * e, this.dirPeak[t] = this.dirPeak[t] * e;
			}
			let e = t / 2 / Math.tan(a * Math.PI / 360), r = l(i.R), m = [];
			for (let e = 0; e < p.length; e++) p[e] && m.push((.2126 * u[e] + .7152 * d[e] + .0722 * f[e]) / p[e]);
			m.sort((e, t) => e - t);
			let h = Math.max(m[m.length >> 1], 1e-4);
			for (let i = 0; i < p.length; i++) {
				if (!p[i]) continue;
				let a = (i % o + .5) * (t / o), l = (Math.floor(i / o) + .5) * (n / s), m = c(r, [
					(a - t / 2) / e,
					(l - n / 2) / e,
					1
				]), g = Math.hypot(m[0], m[1], m[2]), _ = 0, v = -2;
				for (let e = 0; e < b.length; e++) {
					let t = b[e], n = (t[0] * m[0] + t[1] * m[1] + t[2] * m[2]) / g;
					n > v && (v = n, _ = e);
				}
				let y = (.2126 * u[i] + .7152 * d[i] + .0722 * f[i]) / p[i] / h;
				this.dirL[_] = this.dirL[_] + y, this.dirW[_] = this.dirW[_] + 1, y > this.dirPeak[_] && (this.dirPeak[_] = y);
			}
		}
		this.lastMs = r, this.frames++;
	}
	estimate() {
		let { r: e, g: t, b: n, l: r } = this.amb, i = Math.max(e, t, n, 1e-6), a = this.o.tint, o = [
			1 - a + a * e / i,
			1 - a + a * t / i,
			1 - a + a * n / i
		], s = Math.max(...o), c = Math.min(1, Math.max(0, r > 0 ? r ** (1 / 2.2) : 0)), l = [];
		for (let e = 0; e < b.length; e++) this.dirW[e] > .5 && l.push({
			i: e,
			v: this.dirL[e] / this.dirW[e]
		});
		let u = (e) => this.dirPeak[e], d = l.length / b.length, f = null;
		if (l.length >= 4) {
			let e = l.map((e) => e.v).sort((e, t) => e - t), t = e[e.length >> 1], n = l.reduce((e, t) => u(t.i) > u(e.i) ? t : e), r = u(n.i) / Math.max(t, 1e-6);
			if (r >= this.o.minContrast) {
				let e = 0, i = 0, a = 0;
				for (let r of l) {
					let o = b[r.i], s = b[n.i];
					if (o[0] * s[0] + o[1] * s[1] + o[2] * s[2] < .7 || u(r.i) < t * this.o.minContrast) continue;
					let c = u(r.i) - t;
					e += c * o[0], i += c * o[1], a += c * o[2];
				}
				let o = Math.hypot(e, i, a);
				f = {
					dir: o > 0 ? [
						e / o,
						i / o,
						a / o
					] : b[n.i],
					contrast: r,
					confidence: Math.min(1, (r - 1) / 2) * Math.min(1, d / .4)
				};
			}
		}
		let p = [
			o[0] / s,
			o[1] / s,
			o[2] / s
		], m = l.length ? l.reduce((e, t) => e + t.v, 0) / l.length : 0, g = b.map((e, t) => {
			if (this.dirW[t] <= .5 || m <= 0) return null;
			let n = c * this.dirL[t] / this.dirW[t] / m;
			return [
				n * p[0],
				n * p[1],
				n * p[2]
			];
		}), _ = h(b, l.length ? g : b.map(() => [
			c * p[0],
			c * p[1],
			c * p[2]
		]));
		return {
			intensity: c,
			color: p,
			main: f,
			environment: _,
			coverage: d,
			frames: this.frames
		};
	}
	reset() {
		this.amb = {
			r: 0,
			g: 0,
			b: 0,
			l: 0,
			set: !1
		}, this.dirL.fill(0), this.dirW.fill(0), this.dirPeak.fill(0), this.lastMs = -1e400, this.frames = 0;
	}
}, C = [
	0,
	-1,
	0
];
function w(e, t = {}) {
	let n = t.minConfidence ?? .35, r = (t.minElevationDeg ?? 20) * Math.PI / 180, i = .25 + .35 * Math.min(1, Math.max(0, e.intensity) / .6), a = e.main;
	if (!a || a.confidence < n || a.dir[1] <= 0) return {
		shineDir: C,
		strength: i * .8,
		softness: .85,
		directional: !1
	};
	let [o, s, c] = a.dir, l = Math.hypot(o, c);
	if (Math.atan2(s, l) < r && l > 1e-9) {
		s = Math.sin(r);
		let e = Math.cos(r) / l;
		o *= e, c *= e;
	}
	let u = Math.hypot(o, s, c), d = [
		-o / u,
		-s / u,
		-c / u
	], f = Math.min(1, Math.max(0, (a.contrast - 1) / 4));
	return {
		shineDir: d,
		strength: Math.min(.85, i + .3 * f * a.confidence),
		softness: Math.max(.15, .8 - .6 * f * a.confidence),
		directional: !0
	};
}
function T(e, t, n = 0, r = 0) {
	if (!(t[1] < -1e-6)) return [];
	let i = [];
	for (let r of e) {
		let e = (n - r[1]) / t[1], a = Math.max(0, e);
		i.push([r[0] + a * t[0], r[2] + a * t[2]]);
	}
	let a = D(i);
	if (!(r > 0) || a.length < 3) return a;
	let o = a.reduce((e, t) => e + t[0], 0) / a.length, s = a.reduce((e, t) => e + t[1], 0) / a.length;
	return a.map(([e, t]) => {
		let n = Math.hypot(e - o, t - s) || 1;
		return [e + (e - o) / n * r, t + (t - s) / n * r];
	});
}
function E(e, t) {
	let n = [];
	for (let r of [e[0], t[0]]) for (let i of [e[1], t[1]]) for (let a of [e[2], t[2]]) n.push([
		r,
		i,
		a
	]);
	return n;
}
function D(e) {
	let t = [...e].sort((e, t) => e[0] - t[0] || e[1] - t[1]);
	if (t.length < 3) return t;
	let n = (e, t, n) => (t[0] - e[0]) * (n[1] - e[1]) - (t[1] - e[1]) * (n[0] - e[0]), r = [];
	for (let e of t) {
		for (; r.length >= 2 && n(r[r.length - 2], r[r.length - 1], e) <= 0;) r.pop();
		r.push(e);
	}
	let i = [];
	for (let e = t.length - 1; e >= 0; e--) {
		let r = t[e];
		for (; i.length >= 2 && n(i[i.length - 2], i[i.length - 1], r) <= 0;) i.pop();
		i.push(r);
	}
	return r.slice(0, -1).concat(i.slice(0, -1));
}
export { r as _, m as a, o as b, v as c, l as d, c as f, i as g, f as h, S as i, y as l, d as m, T as n, g as o, u as p, w as r, h as s, E as t, p as u, a as v, t as y };

