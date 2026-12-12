// src/sdk-types.ts
var e = class extends Error {
	code;
	retryable;
	constructor(e, t, n = !1, r) {
		super(t), this.code = e, this.retryable = n, this.name = "ArMapSdkError", r !== void 0 && (this.reason = r);
	}
};
// src/math.ts
function t(e, t) {
	let [n, r, i, a] = e, o = 2 * (r * t[2] - i * t[1]), s = 2 * (i * t[0] - n * t[2]), c = 2 * (n * t[1] - r * t[0]);
	return [
		t[0] + a * o + (r * c - i * s),
		t[1] + a * s + (i * o - n * c),
		t[2] + a * c + (n * s - r * o)
	];
}
function n(e, t) {
	let [n, r, i, a] = e, [o, s, c, l] = t;
	return [
		a * o + n * l + r * c - i * s,
		a * s - n * c + r * l + i * o,
		a * c + n * s - r * o + i * l,
		a * l - n * o - r * s - i * c
	];
}
var r = (e) => e.every(Number.isFinite);
function i(e, t = 1e-6) {
	return !e || e.t?.length !== 3 || e.q?.length !== 4 || !r(e.t) || !r(e.q) ? !1 : Math.abs(Math.hypot(...e.q) - 1) <= t;
}
function a(e) {
	return e %= 2 * Math.PI, e <= -Math.PI ? e += 2 * Math.PI : e > Math.PI && (e -= 2 * Math.PI), e;
}
var o = {
	t: [
		0,
		0,
		0
	],
	q: [
		0,
		0,
		0,
		1
	]
};
function s(e, r) {
	let i = t(e.q, r.t);
	return {
		t: [
			e.t[0] + i[0],
			e.t[1] + i[1],
			e.t[2] + i[2]
		],
		q: n(e.q, r.q)
	};
}
function c(e) {
	let n = [
		-e.q[0],
		-e.q[1],
		-e.q[2],
		e.q[3]
	], r = t(n, e.t);
	return {
		t: [
			-r[0],
			-r[1],
			-r[2]
		],
		q: n
	};
}
// src/engine-frames.ts
var l = (e, t = "lh") => t === "rh" ? [
	e[0],
	e[1],
	e[2]
] : [
	e[0],
	e[1],
	-e[2]
], u = l, d = (e, t = "lh") => t === "rh" ? [
	e[0],
	e[1],
	e[2],
	e[3]
] : [
	-e[0],
	-e[1],
	e[2],
	e[3]
], f = d;
function p(e, t = "lh") {
	if (!i(e)) throw RangeError("pose is not rigid (non-finite or non-unit quaternion)");
	return {
		t: l(e.t, t),
		q: d(e.q, t)
	};
}
var m = p, h = "ar-map/local-rh-y-up/v1", g = /^[A-Za-z0-9_-]{1,80}$/, _ = /^[1-9][0-9]{0,18}$/, v = /* @__PURE__ */ new Set([
	"idle",
	"syncing",
	"ready",
	"stale",
	"reset",
	"unauthorized",
	"closed"
]), y = /* @__PURE__ */ new Set([
	"UNSUPPORTED",
	"PERMISSION_DENIED",
	"TRACKING_LOST",
	"REVISION_MISMATCH",
	"CONFLICT",
	"UNAUTHORIZED",
	"RATE_LIMITED",
	"NETWORK",
	"INVALID_ARGUMENT",
	"NOT_FOUND",
	"CANCELLED",
	"INTERNAL"
]);
function b(t, n) {
	if (t.tracking !== "tracking" && t.tracking !== "limited") throw new e("TRACKING_LOST", "no current map pose");
	if (!i(n) || !i(t.pose)) throw new e("INVALID_ARGUMENT", "pose is not rigid");
	return s(c(t.pose), n);
}
var x = [
	"camera",
	"orientation",
	"metric6dof",
	"persistentRelocalization",
	"planeHitTest",
	"depth",
	"lightEstimate",
	"markerDetection",
	"backgroundTracking",
	"geoPosition",
	"sharedAnchors"
];
function S() {
	let e = /* @__PURE__ */ new Uint8Array(8);
	return globalThis.crypto.getRandomValues(e), [...e].map((e) => e.toString(16).padStart(2, "0")).join("");
}
var C = class {
	opts;
	context;
	anchors;
	sync;
	syncRun = null;
	syncLoop = null;
	inflight = /* @__PURE__ */ new Set();
	poseHandlers = /* @__PURE__ */ new Set();
	stateHandlers = /* @__PURE__ */ new Set();
	waiters = /* @__PURE__ */ new Set();
	stopped = !1;
	state = "initializing";
	deliveredState = null;
	pending = null;
	flushQueued = !1;
	epoch = 0;
	fresh = !0;
	room = null;
	consistency = "unverified";
	lastSeenMs = -1e400;
	lastCaptureMs = -1e400;
	constructor(t) {
		let n = t.context;
		if (n) {
			if (![
				n.spaceId,
				n.mapId,
				n.frameId,
				n.mapRevision
			].every((e) => typeof e == "string" && g.test(e)) || !Number.isSafeInteger(n.generation) || n.generation < 0) throw new e("INVALID_ARGUMENT", "invalid map context");
			if (t.mapId !== void 0 && t.mapId !== n.mapId || t.mapRevision !== void 0 && t.mapRevision !== n.mapRevision) throw new e("INVALID_ARGUMENT", "mapId / mapRevision disagree with the context");
		}
		let r = n?.mapId ?? t.mapId, i = n?.mapRevision ?? t.mapRevision;
		if (!r || !i) throw new e("INVALID_ARGUMENT", "mapId and mapRevision (or a context) are required");
		if ((t.anchors || t.sync) && !n) throw new e("INVALID_ARGUMENT", "an anchor or sync transport needs a map context");
		this.context = n ? Object.freeze({ ...n }) : null, this.anchors = t.anchors ?? null, this.sync = t.sync ?? null;
		let a = t.freezeMs ?? 300;
		if (!(a >= 0) || !Number.isFinite(a)) throw new e("INVALID_ARGUMENT", "freezeMs must be a finite number ≥ 0");
		this.opts = {
			mapId: r,
			mapRevision: i,
			frameId: n?.frameId ?? r,
			worldTracking: t.worldTracking,
			freezeMs: a,
			source: t.source ?? "marker-core",
			sessionId: t.sessionId ?? `s-${S()}`,
			schedule: t.schedule ?? ((e) => queueMicrotask(e))
		};
	}
	get trackingState() {
		return this.state;
	}
	get sessionEpoch() {
		return `${this.opts.sessionId}#${this.epoch}`;
	}
	capabilities() {
		let e = {};
		for (let t of x) e[t] = {
			status: "unavailable",
			reason: "not provided by the marker adapter"
		};
		return e.camera = { status: "available" }, e.markerDetection = { status: "available" }, e.persistentRelocalization = {
			status: "available",
			reason: "printed-marker bindings of one room"
		}, (this.anchors || this.sync) && (e.sharedAnchors = {
			status: "available",
			reason: `configured anchors-v2 server, bound to the map context${this.sync ? ", with anchor sync" : ""}`
		}), this.opts.worldTracking ? (e.metric6dof = {
			status: "available",
			reason: "platform world tracking"
		}, e.orientation = { status: "available" }, {
			flags: e,
			mode: "STANDARD",
			epoch: this.sessionEpoch
		}) : (e.orientation = {
			status: "unknown",
			reason: "only while a marker is seen"
		}, {
			flags: e,
			mode: "LIGHT",
			submode: "marker-relative",
			reason: "no world tracking: pose only while a marker is in view",
			epoch: this.sessionEpoch
		});
	}
	subscribePose(e) {
		return this.stopped ? () => {} : (this.poseHandlers.add(e), () => this.poseHandlers.delete(e));
	}
	subscribeState(e) {
		return this.stopped ? () => {} : (this.stateHandlers.add(e), () => this.stateHandlers.delete(e));
	}
	push(e) {
		if (this.stopped) return !1;
		let t = e.captureMonotonicMs;
		return !Number.isFinite(t) || t <= this.lastCaptureMs || e.fix.kind === "ok" && !i(e.fix.sessionFromRoom) ? !1 : (this.lastCaptureMs = t, this.opts.worldTracking ? this.stepStandard(e) : this.stepLight(e), !0);
	}
	tick(e) {
		this.stopped || this.opts.worldTracking || !Number.isFinite(e) || this.room && e - this.lastSeenMs > this.opts.freezeMs && this.loseRoom();
	}
	stepStandard(e) {
		if (e.world === "lost" || e.world === "none") {
			this.loseRoom();
			return;
		}
		if (e.fix.kind === "ok" ? (this.room = e.fix.sessionFromRoom, this.consistency = e.fix.consistency) : e.fix.kind === "conflict" && this.room && (this.consistency = "conflict"), !this.room) return;
		let t = e.world === "limited" || this.consistency === "conflict" ? "limited" : "tracking";
		this.emit(t, e.captureMonotonicMs);
	}
	stepLight(e) {
		e.fix.kind === "ok" ? (this.room = e.fix.sessionFromRoom, this.consistency = e.fix.consistency, this.lastSeenMs = e.captureMonotonicMs, this.emit("tracking", e.captureMonotonicMs)) : this.room && (e.captureMonotonicMs - this.lastSeenMs > this.opts.freezeMs ? this.loseRoom() : (e.fix.kind === "conflict" && (this.consistency = "conflict"), this.emit("limited", this.lastSeenMs)));
	}
	loseRoom() {
		this.room = null, this.consistency = "unverified", this.pending = null, this.fresh = !0, this.setState("lost");
	}
	emit(e, t) {
		if (!this.room) return;
		this.fresh &&= (this.epoch += 1, !1);
		let n = h, r = {
			kind: "session",
			id: this.opts.sessionId,
			revision: String(this.epoch),
			convention: n
		}, i = {
			kind: "map",
			id: this.opts.frameId,
			revision: this.opts.mapRevision,
			convention: n
		}, a = this.room;
		this.pending = {
			pose: {
				parent: r,
				child: i,
				t: [
					a.t[0],
					a.t[1],
					a.t[2]
				],
				q: [
					a.q[0],
					a.q[1],
					a.q[2],
					a.q[3]
				]
			},
			covariance6: null,
			observedDofs: [
				!0,
				!0,
				!0,
				!0,
				!0,
				!0
			],
			source: this.opts.source,
			correlationGroup: `marker:${this.opts.mapId}`,
			captureMonotonicMs: t,
			sessionEpoch: this.sessionEpoch,
			tracking: e,
			consistency: this.consistency,
			calibrated: !1
		}, this.setState(e);
	}
	setState(e) {
		this.state = e, this.queueFlush();
	}
	queueFlush() {
		this.flushQueued || (this.flushQueued = !0, this.opts.schedule(() => this.flush()));
	}
	flush() {
		if (this.flushQueued = !1, this.stopped) return;
		if (this.state !== this.deliveredState) {
			this.deliveredState = this.state;
			for (let e of [...this.stateHandlers]) e(this.state);
		}
		let e = this.pending;
		if (this.pending = null, e && !this.stopped) {
			for (let t of [...this.poseHandlers]) t(e);
			if (e.tracking === "tracking") {
				for (let t of [...this.waiters]) t.resolve(e);
				this.waiters.clear();
			}
		}
	}
	localize(t = {}, n) {
		return this.stopped ? Promise.reject(new e("CANCELLED", "session stopped")) : t.spaceId !== void 0 && t.spaceId !== this.context?.spaceId ? Promise.reject(new e("INVALID_ARGUMENT", "space is not the one this session is bound to")) : t.mapId !== void 0 && t.mapId !== this.opts.mapId ? Promise.reject(new e("INVALID_ARGUMENT", "map is not the one this session tracks")) : n?.aborted ? Promise.reject(new e("CANCELLED", "aborted")) : new Promise((t, r) => {
			let i = {
				resolve: (e) => {
					n?.removeEventListener("abort", a), t(e);
				},
				reject: (e) => {
					n?.removeEventListener("abort", a), r(e);
				}
			}, a = () => {
				this.waiters.delete(i), i.reject(new e("CANCELLED", "aborted"));
			};
			n?.addEventListener("abort", a, { once: !0 }), this.waiters.add(i);
		});
	}
	async createAnchor(t, n) {
		let r = this.requireAnchors("createAnchor");
		if (!t || typeof t.idempotencyKey != "string" || !g.test(t.idempotencyKey) || !i({
			t: t.t,
			q: t.q
		})) throw new e("INVALID_ARGUMENT", "createAnchor: idempotencyKey and a rigid T_map_from_anchor are required");
		let a = await this.call((e) => r.create({
			idempotencyKey: t.idempotencyKey,
			t: [...t.t],
			q: [...t.q]
		}, e), n);
		return this.resolveAnchor(a.anchorId, n);
	}
	async resolveAnchor(t, n) {
		let r = this.requireAnchors("resolveAnchor");
		if (typeof t != "string" || !g.test(t)) throw new e("INVALID_ARGUMENT", "invalid anchor id");
		let a = await this.call((e) => r.resolve(t, e), n), o = this.context;
		if (a.mapRevision !== o.mapRevision || a.generation !== o.generation || a.pose.parent.kind !== "map" || a.pose.parent.id !== o.frameId) throw new e("REVISION_MISMATCH", "anchor does not belong to the session map context");
		if (a.id !== t || a.pose.child.kind !== "anchor" || !i(a.pose)) throw new e("INTERNAL", "malformed anchor record");
		return a;
	}
	async updateAnchor(t, n, r) {
		let a = this.requireAnchors("updateAnchor");
		if (!a.update) throw new e("UNSUPPORTED", "updateAnchor: the anchor transport has no update");
		if (typeof t != "string" || !g.test(t) || !n || typeof n.anchorVersion != "string" || !_.test(n.anchorVersion) || !i({
			t: n.t,
			q: n.q
		})) throw new e("INVALID_ARGUMENT", "updateAnchor: anchor id, anchorVersion and a rigid T_map_from_anchor are required");
		let o = a.update.bind(a), s = await this.call((e) => o({
			anchorId: t,
			anchorVersion: n.anchorVersion,
			t: [...n.t],
			q: [...n.q]
		}, e), r);
		if (s.anchorId !== t || s.deleted !== !1 || !_.test(s.anchorVersion)) throw new e("INTERNAL", "malformed update receipt");
		return this.requestAnchorSync(), this.resolveAnchor(t, r);
	}
	async deleteAnchor(t, n, r) {
		let i = this.requireAnchors("deleteAnchor");
		if (!i.remove) throw new e("UNSUPPORTED", "deleteAnchor: the anchor transport has no remove");
		if (typeof t != "string" || !g.test(t) || typeof n != "string" || !_.test(n)) throw new e("INVALID_ARGUMENT", "deleteAnchor: anchor id and anchorVersion are required");
		let a = i.remove.bind(i), o = await this.call((e) => a({
			anchorId: t,
			anchorVersion: n
		}, e), r);
		if (o.anchorId !== t || o.deleted !== !0 || !_.test(o.anchorVersion)) throw new e("INTERNAL", "malformed delete receipt");
		return this.requestAnchorSync(), {
			anchorId: t,
			anchorVersion: o.anchorVersion
		};
	}
	anchorSnapshot() {
		if (!this.sync) throw new e("UNSUPPORTED", "anchorSnapshot: no sync transport configured for this session");
		return this.checkSnapshot(this.sync.snapshot());
	}
	syncAnchors(t) {
		if (this.stopped) return Promise.reject(new e("CANCELLED", "session stopped"));
		let n = this.sync;
		if (!n) return Promise.reject(new e("UNSUPPORTED", "syncAnchors: no sync transport configured for this session"));
		if (!this.syncRun) {
			let e = this.call((e) => n.refresh(e), t).then((e) => this.checkSnapshot(e));
			this.syncRun = e;
			let r = () => {
				this.syncRun === e && (this.syncRun = null);
			};
			e.then(r, r);
		}
		return this.syncRun;
	}
	startAnchorSync(t, n = {}) {
		if (this.stopped) throw new e("CANCELLED", "session stopped");
		if (!this.sync) throw new e("UNSUPPORTED", "startAnchorSync: no sync transport configured for this session");
		if (this.syncLoop) throw new e("CONFLICT", "startAnchorSync: a sync loop is already running");
		if (typeof t != "function") throw new e("INVALID_ARGUMENT", "startAnchorSync: handler is required");
		let r = n.intervalMs ?? 3e3, i = n.jitter ?? .2, a = n.maxBackoffMs ?? 6e4;
		if (!Number.isInteger(r) || r < 1e3 || r > 6e4 || !(i >= 0 && i <= .5) || !Number.isInteger(a) || a < r || a > 6e5) throw new e("INVALID_ARGUMENT", "startAnchorSync: intervalMs 1000–60000, jitter 0–0.5, maxBackoffMs intervalMs–600000");
		let o = n.random ?? Math.random, s = n.setTimer ?? ((e, t) => setTimeout(e, t)), c = n.clearTimer ?? ((e) => clearTimeout(e)), l = !1, u = !1, d = !1, f = {
			handler: t,
			timer: void 0,
			delay: r,
			wake: () => {
				this.syncLoop === f && (l ? u = !0 : (f.timer !== void 0 && c(f.timer), f.timer = s(_, 0)));
			},
			stop: () => {
				d = !0, p();
			}
		}, p = () => {
			this.syncLoop === f && (this.syncLoop = null, f.timer !== void 0 && c(f.timer), f.timer = void 0);
		}, m = () => this.syncLoop === f && !this.stopped, h = (e) => {
			!d && !this.stopped && this.opts.schedule(() => !d && !this.stopped && t(e));
		}, g = (e) => {
			let t = e * i * (2 * o() - 1);
			f.timer = s(_, Math.max(0, Math.round(e + t)));
		}, _ = () => {
			f.timer = void 0, m() && (l = !0, this.syncAnchors().then((e) => {
				l = !1, m() && (f.delay = r, h({
					kind: "snapshot",
					snapshot: e
				}), u ? (u = !1, g(0)) : g(r));
			}, (t) => {
				if (l = !1, u = !1, !m()) return;
				let n = t instanceof e ? t : new e("INTERNAL", "sync failed");
				if (n.code === "CANCELLED") return;
				let i = n.reason ? {
					code: n.code,
					retryable: n.retryable,
					reason: n.reason
				} : {
					code: n.code,
					retryable: n.retryable
				};
				n.retryable ? (h({
					kind: "error",
					error: i,
					final: !1
				}), f.delay = n.code === "RATE_LIMITED" ? Math.max(6e4, r) : Math.min(a, f.delay * 2), g(f.delay)) : (h({
					kind: "error",
					error: i,
					final: !0
				}), p());
			}));
		};
		return this.syncLoop = f, f.timer = s(_, 0), f.stop;
	}
	requestAnchorSync() {
		this.syncLoop?.wake();
	}
	checkSnapshot(t) {
		if (!t || !v.has(t.status) || !Array.isArray(t.anchors) || t.cursor !== null && typeof t.cursor != "string") throw new e("INTERNAL", "malformed sync snapshot");
		let n = t.status;
		if (n !== "ready") return Object.freeze({
			status: n,
			cursor: null,
			anchors: Object.freeze([])
		});
		let r = this.context;
		for (let n of t.anchors) {
			if (n.mapRevision !== r.mapRevision || n.generation !== r.generation || n.pose.parent.kind !== "map" || n.pose.parent.id !== r.frameId) throw new e("REVISION_MISMATCH", "synced anchor does not belong to the session map context");
			if (typeof n.id != "string" || !g.test(n.id) || n.pose.child.kind !== "anchor" || n.pose.child.id !== n.id || !i(n.pose)) throw new e("INTERNAL", "malformed synced anchor");
		}
		return Object.freeze({
			status: n,
			cursor: t.cursor,
			anchors: t.anchors
		});
	}
	requireAnchors(t) {
		if (this.stopped) throw new e("CANCELLED", "session stopped");
		if (!this.anchors) throw new e("UNSUPPORTED", `${t}: no anchor server configured for this session`);
		return this.anchors;
	}
	async call(t, n) {
		if (n?.aborted) throw new e("CANCELLED", "aborted");
		let r = new AbortController(), i = () => r.abort();
		n?.addEventListener("abort", i, { once: !0 }), this.inflight.add(r);
		try {
			let n = await t(r.signal);
			if (r.signal.aborted) throw new e("CANCELLED", this.stopped ? "session stopped" : "aborted");
			return n;
		} catch (t) {
			if (r.signal.aborted) throw new e("CANCELLED", this.stopped ? "session stopped" : "aborted");
			if (t instanceof e) throw t;
			let n = t?.code;
			if (typeof n == "string" && y.has(n)) {
				let r = t.reason;
				throw new e(n, `anchor transport: ${n}`, t.retryable === !0, n === "CONFLICT" && (r === "STALE_VERSION" || r === "IDEMPOTENCY_CONFLICT") ? r : void 0);
			}
			throw n === "BUSY" ? new e("CONFLICT", "sync transport busy", !0) : n === "CAPACITY" ? new e("INTERNAL", "sync transport: map exceeds the client capacity") : new e("INTERNAL", "anchor transport failed");
		} finally {
			n?.removeEventListener("abort", i), this.inflight.delete(r);
		}
	}
	nearbyAnchors(e, t) {
		return this.unsupported("nearbyAnchors");
	}
	checkScene(e) {
		return this.unsupported("checkScene");
	}
	unsupported(t) {
		return Promise.reject(new e(this.stopped ? "CANCELLED" : "UNSUPPORTED", `${t}: not implemented by the server yet (sdk-server-v1)`));
	}
	stop() {
		if (!this.stopped) {
			this.stopped = !0, this.state = "stopped", this.pending = null;
			let t = [...this.stateHandlers];
			this.poseHandlers.clear(), this.stateHandlers.clear();
			for (let e of t) e("stopped");
			for (let t of [...this.waiters]) t.reject(new e("CANCELLED", "session stopped"));
			this.waiters.clear();
			for (let e of [...this.inflight]) e.abort();
			this.inflight.clear(), this.syncLoop?.stop(), this.sync?.close();
		}
		return Promise.resolve();
	}
}, w = {
	tracking: "tracking",
	limited: "limited",
	initializing: "limited",
	lost: "lost"
};
function T(e, t = {}) {
	let n = t.roomInVo ?? o;
	if (!i(n)) throw RangeError("roomInVo is not rigid");
	let r = w[e.state], a = e.pose === null || e.state !== "tracking" && e.state !== "limited" ? { kind: "none" } : e.consistency === "conflict" ? { kind: "conflict" } : {
		kind: "ok",
		sessionFromRoom: {
			t: [...n.t],
			q: [...n.q]
		},
		consistency: e.consistency
	};
	return {
		captureMonotonicMs: e.tMs,
		world: r,
		fix: a
	};
}
function E(e) {
	return e.pose && i(e.pose) ? {
		t: [...e.pose.t],
		q: [...e.pose.q]
	} : null;
}
// src/render-pose.ts
var D = (e) => [
	-e[0],
	-e[1],
	-e[2],
	e[3]
];
function O(e) {
	let t = Math.hypot(e[0], e[1], e[2], e[3]) || 1, n = e[3] < 0 ? -1 / t : 1 / t;
	return [
		e[0] * n,
		e[1] * n,
		e[2] * n,
		e[3] * n
	];
}
function k(e) {
	let t = O(e), n = Math.hypot(t[0], t[1], t[2]);
	if (n < 1e-12) return [
		2 * t[0],
		2 * t[1],
		2 * t[2]
	];
	let r = 2 * Math.atan2(n, t[3]);
	return [
		t[0] / n * r,
		t[1] / n * r,
		t[2] / n * r
	];
}
function A(e) {
	let t = Math.hypot(e[0], e[1], e[2]);
	if (t < 1e-12) return O([
		e[0] / 2,
		e[1] / 2,
		e[2] / 2,
		1
	]);
	let n = Math.sin(t / 2) / t;
	return [
		e[0] * n,
		e[1] * n,
		e[2] * n,
		Math.cos(t / 2)
	];
}
function j(e, t, r) {
	let i = k(n(D(e), t));
	return O(n(e, A([
		i[0] * r,
		i[1] * r,
		i[2] * r
	])));
}
var M = (e, t) => [
	e[0] * t,
	e[1] * t,
	e[2] * t
], N = (e, t) => [
	e[0] + t[0],
	e[1] + t[1],
	e[2] + t[2]
], P = (e, t) => [
	e[0] - t[0],
	e[1] - t[1],
	e[2] - t[2]
], F = (e) => Math.hypot(e[0], e[1], e[2]), I = class {
	o;
	last = null;
	prev = null;
	v = [
		0,
		0,
		0
	];
	w = [
		0,
		0,
		0
	];
	offT = [
		0,
		0,
		0
	];
	offR = [
		0,
		0,
		0
	];
	offAtMs = 0;
	shown = null;
	gyro = [];
	constructor(e = {}) {
		this.o = {
			mode: "predict",
			maxHorizonMs: 60,
			velocityAlpha: .5,
			correctionMs: 60,
			snapM: .25,
			snapDeg: 15,
			gapMs: 250,
			gyroMaxAgeMs: 100,
			...e
		};
	}
	reset() {
		this.last = this.prev = this.shown = null, this.v = [
			0,
			0,
			0
		], this.w = [
			0,
			0,
			0
		], this.offT = [
			0,
			0,
			0
		], this.offR = [
			0,
			0,
			0
		];
	}
	push(e, t, r = e) {
		if (!t) {
			this.reset();
			return;
		}
		if (this.last && e <= this.last.tMs) return;
		let i = {
			tMs: e,
			pose: {
				t: [...t.t],
				q: O(t.q)
			}
		}, a = this.o.mode === "predict" && this.shown ? this.poseAt(r) : null, o = this.last;
		if (o && e - o.tMs <= this.o.gapMs) {
			let t = e - o.tMs, r = this.o.velocityAlpha, a = M(P(i.pose.t, o.pose.t), 1 / t), s = M(k(n(i.pose.q, D(o.pose.q))), 1 / t);
			this.v = N(M(a, r), M(this.v, 1 - r)), this.w = N(M(s, r), M(this.w, 1 - r));
		} else this.v = [
			0,
			0,
			0
		], this.w = [
			0,
			0,
			0
		];
		if (this.prev = o, this.last = i, this.offT = [
			0,
			0,
			0
		], this.offR = [
			0,
			0,
			0
		], a) {
			let e = this.base(r), t = P(a.t, e.t), i = k(n(a.q, D(e.q))), o = F(i) * 180 / Math.PI;
			F(t) <= this.o.snapM && o <= this.o.snapDeg && (this.offT = t, this.offR = i, this.offAtMs = r);
		}
	}
	pushGyro(e, t) {
		if (!Number.isFinite(e) || !t.every(Number.isFinite)) return;
		let n = this.gyro;
		if (!(n.length && e <= n[n.length - 1].tMs)) for (n.push({
			tMs: e,
			w: M(t, .001)
		}); n.length > 2 && n[0].tMs < e - 1e3;) n.shift();
	}
	gyroDelta(e, t, r) {
		let i = this.gyro;
		if (!i.length || r - i[i.length - 1].tMs > this.o.gyroMaxAgeMs || i[0].tMs > e) return null;
		let a = [
			0,
			0,
			0,
			1
		];
		for (let r = 0; r < i.length; r++) {
			let o = Math.max(e, i[r].tMs), s = Math.min(t, r + 1 < i.length ? i[r + 1].tMs : 1e400);
			s > o && (a = n(a, A(M(i[r].w, s - o))));
		}
		return k(a);
	}
	at(e) {
		let t = this.poseAt(e);
		return t && (this.shown = {
			tMs: e,
			pose: t
		}), t;
	}
	poseAt(e) {
		let t = this.base(e);
		if (!t || this.o.mode !== "predict") return t;
		let r = Math.exp(-Math.max(0, e - this.offAtMs) / this.o.correctionMs);
		return r < .001 ? t : {
			t: N(t.t, M(this.offT, r)),
			q: O(n(A(M(this.offR, r)), t.q))
		};
	}
	base(e) {
		let t = this.last;
		if (!t) return null;
		if (this.o.mode === "hold") return t.pose;
		if (this.o.mode === "interpolate") {
			let n = this.prev;
			if (!n) return t.pose;
			let r = t.tMs - n.tMs, i = Math.min(1, Math.max(0, (e - r - n.tMs) / r));
			return {
				t: N(n.pose.t, M(P(t.pose.t, n.pose.t), i)),
				q: j(n.pose.q, t.pose.q, i)
			};
		}
		let r = Math.min(this.o.maxHorizonMs, Math.max(0, e - t.tMs)), i = N(t.pose.t, M(this.v, r)), a = r > 0 ? this.gyroDelta(t.tMs, t.tMs + r, e) : null;
		return a ? {
			t: i,
			q: O(n(t.pose.q, A(a)))
		} : {
			t: i,
			q: O(n(A(M(this.w, r)), t.pose.q))
		};
	}
}, L = (e, t) => [
	e[0] * t[0] + e[1] * t[1] + e[2] * t[2],
	e[3] * t[0] + e[4] * t[1] + e[5] * t[2],
	e[6] * t[0] + e[7] * t[1] + e[8] * t[2]
];
// ../../prototypes/visual-tracking/src/imu.ts
function R(e = 0) {
	let t = e * Math.PI / 180, n = Math.round(Math.cos(t) * 1e9) / 1e9, r = Math.round(Math.sin(t) * 1e9) / 1e9;
	return [
		n,
		-r,
		0,
		-r,
		-n,
		0,
		0,
		0,
		-1
	];
}
// ../../prototypes/visual-tracking/src/sensors.ts
async function z(e) {
	try {
		return (await navigator.permissions.query({ name: e })).state !== "denied";
	} catch {
		return !0;
	}
}
function B(e, t, n) {
	let r = globalThis.Gyroscope, i = globalThis.Accelerometer;
	return !r || !i ? (n.push("Generic Sensor API недоступен"), Promise.resolve(null)) : Promise.all([z("gyroscope"), z("accelerometer")]).then(([a, o]) => !a || !o ? (n.push("нет разрешения на гироскоп/акселерометр"), null) : new Promise((a) => {
		let o, s;
		try {
			o = new r({
				frequency: e,
				referenceFrame: "device"
			}), s = new i({
				frequency: e,
				referenceFrame: "device"
			});
		} catch (e) {
			n.push(`Generic Sensor: ${String(e)}`), a(null);
			return;
		}
		let c = null, l = !1, u = (e) => {
			n.push(`Generic Sensor: ${e.error?.message ?? "ошибка"}`), o.stop(), s.stop(), l || (l = !0, a(null));
		};
		o.addEventListener("error", u), s.addEventListener("error", u), s.addEventListener("reading", () => {
			s.x !== null && s.y !== null && s.z !== null && (c = [
				s.x,
				s.y,
				s.z
			]);
		}), o.addEventListener("reading", () => {
			l || (l = !0, a({
				info: {
					api: "generic-sensor",
					requestedHz: e,
					notes: n
				},
				stop: () => (o.stop(), s.stop())
			})), c && o.x !== null && o.y !== null && o.z !== null && o.timestamp !== null && t({
				tMs: o.timestamp,
				gyro: [
					o.x,
					o.y,
					o.z
				],
				accel: c
			});
		}), o.start(), s.start(), setTimeout(() => {
			l || (l = !0, n.push("Generic Sensor: нет данных за 1,5 с"), o.stop(), s.stop(), a(null));
		}, 1500);
	}));
}
async function V(e, t, n) {
	if (typeof DeviceMotionEvent > "u") return t.push("DeviceMotionEvent недоступен"), null;
	let r = DeviceMotionEvent;
	if (r.requestPermission && await r.requestPermission().catch(() => "denied") !== "granted") return t.push("devicemotion: нет разрешения"), null;
	let i = Math.PI / 180, a = (t) => {
		let n = t.accelerationIncludingGravity, r = t.rotationRate;
		n && r && n.x !== null && n.y !== null && n.z !== null && r.alpha !== null && r.beta !== null && r.gamma !== null && e({
			tMs: t.timeStamp,
			gyro: [
				r.beta * i,
				r.gamma * i,
				r.alpha * i
			],
			accel: [
				n.x,
				n.y,
				n.z
			]
		});
	};
	return window.addEventListener("devicemotion", a), {
		info: {
			api: "devicemotion",
			requestedHz: n,
			notes: t
		},
		stop: () => window.removeEventListener("devicemotion", a)
	};
}
async function H(e, t = 60) {
	let n = [];
	return await B(t, e, n) || await V(e, n, t) || {
		info: {
			api: "none",
			requestedHz: t,
			notes: n
		},
		stop: () => {}
	};
}
// ../../prototypes/visual-tracking/src/frame-loop.ts
function U(e, t) {
	if (!e.length) return NaN;
	let n = [...e].sort((e, t) => e - t);
	return n[Math.min(n.length - 1, Math.max(0, Math.ceil(t / 100 * n.length) - 1))];
}
var W = class {
	send;
	now;
	busy = !1;
	sent = 0;
	dropped = 0;
	doneN = 0;
	errors = 0;
	ms = [];
	winStart = -1;
	winCount = 0;
	fps = 0;
	constructor(e, t = () => performance.now()) {
		this.send = e, this.now = t;
	}
	offer(e) {
		if (this.busy) return this.dropped++, !1;
		this.busy = !0, this.sent++;
		try {
			this.send(e);
		} catch (e) {
			throw this.busy = !1, e;
		}
		return !0;
	}
	done(e) {
		if (this.busy = !1, e === null) {
			this.errors++;
			return;
		}
		this.doneN++, this.ms.push(e), this.ms.length > 300 && this.ms.shift();
		let t = this.now();
		this.winStart < 0 ? this.winStart = t : (this.winCount++, t - this.winStart >= 1e3 && (this.fps = this.winCount * 1e3 / (t - this.winStart), this.winStart = t, this.winCount = 0));
	}
	get inFlight() {
		return this.busy;
	}
	stats() {
		return {
			sent: this.sent,
			dropped: this.dropped,
			done: this.doneN,
			errors: this.errors,
			workerMsP50: U(this.ms, 50),
			workerMsP95: U(this.ms, 95),
			fps: this.fps
		};
	}
};
// ../../prototypes/visual-tracking/src/runtime.ts
function G(e, t, n, r) {
	let i = r ?? [
		0,
		0,
		0
	], a = L(t, [
		e.gyro[0] - i[0],
		e.gyro[1] - i[1],
		e.gyro[2] - i[2]
	]);
	return {
		tMs: e.tMs - n,
		omega: [
			a[0],
			-a[1],
			-a[2]
		]
	};
}
async function K(e) {
	let { id: t, sizeM: n } = e.marker;
	if (!(Number.isInteger(t) && t >= 0 && t < 250)) throw RangeError("marker id must be 0..249");
	if (!(n > .02 && n < 2)) throw RangeError("marker size must be 0.02..2 m");
	if (!e.stream && !navigator.mediaDevices?.getUserMedia) throw Error("camera API unavailable (https or localhost needed)");
	let r = [], i = /* @__PURE__ */ new Set(), a = R(screen.orientation?.angle ?? 0), o = null, s = null, c = e.imu === !1 ? null : await H((e) => {
		if (r.push(e), r.length > 600 && r.shift(), o === null || !i.size) return;
		let t = G(e, a, o, s);
		for (let e of i) e(t.tMs, t.omega);
	}), l = !e.stream, u;
	try {
		u = e.stream ?? await navigator.mediaDevices.getUserMedia({
			audio: !1,
			video: {
				facingMode: { ideal: "environment" },
				width: { ideal: 1280 },
				height: { ideal: 960 },
				frameRate: { ideal: 30 }
			}
		});
	} catch (e) {
		throw c?.stop(), e;
	}
	let d = e.video;
	d.srcObject !== u && (d.srcObject = u), d.muted = !0, d.playsInline = !0, await d.play(), d.videoWidth || await new Promise((e) => d.addEventListener("loadedmetadata", () => e(), { once: !0 }));
	let f = Math.round(e.width ?? 480), p = Math.round(f * d.videoHeight / d.videoWidth / 2) * 2, m = u.getVideoTracks()[0]?.getSettings(), h = e.createWorker ? e.createWorker() : new Worker(new URL(
		/* @vite-ignore */
		new URL("assets/worker-BQzmqEHR.js", import.meta.url).href,
		"" + import.meta.url
	), {
		type: "module",
		name: "ar-map-vo"
	}), g = /* @__PURE__ */ new Set(), _ = /* @__PURE__ */ new Set(), v = (typeof OffscreenCanvas < "u" ? new OffscreenCanvas(f, p) : Object.assign(document.createElement("canvas"), {
		width: f,
		height: p
	})).getContext("2d", { willReadFrequently: !0 }), y = null, b = 0, x = (e, t = []) => h.postMessage(e, t), S = new W((e) => {
		v.drawImage(d, 0, 0, f, p);
		let t = v.getImageData(0, 0, f, p), n = t.data.buffer;
		y && y.byteLength === n.byteLength && (new Uint8ClampedArray(y).set(t.data), n = y, y = null);
		let i = r;
		r = [], x({
			type: "frame",
			seq: ++b,
			tMs: e,
			width: f,
			height: p,
			buffer: n,
			imu: i
		}, [n]);
	});
	h.onmessage = (e) => {
		let t = e.data;
		if (t.type === "snapshot") return;
		if (t.buffer && (y = t.buffer), t.type === "error") {
			S.done(null);
			for (let e of _) e(t.message);
			return;
		}
		S.done(t.workerMs), o = t.out.imu?.offsetMs ?? o, s = t.out.imu?.gyroBias ?? s;
		let n = {
			out: t.out,
			K: t.K,
			intrinsics: t.intrinsics,
			workerMs: t.workerMs,
			perf: t.perf,
			core: {
				ba: t.ba.impl,
				vision: t.vision.impl
			}
		};
		for (let e of g) e(n);
	}, h.onerror = (e) => {
		for (let t of _) t(e.message || "worker error");
	}, x({
		type: "start",
		cfg: {
			markerId: t,
			markerSizeM: n,
			imu: !!c && c.info.api !== "none",
			screenAngleDeg: screen.orientation?.angle ?? 0
		},
		hfovDeg: e.hfovDeg ?? null,
		focalTimeoutMs: 8e3,
		detectEvery: Math.max(1, Math.round(e.detectEvery ?? 1)),
		recordGray: !1,
		adaptive: e.adaptive === void 0 ? {
			targetFps: 24,
			startLevel: 1
		} : e.adaptive,
		ba: e.core === "ts" ? "ts" : "wasm",
		vision: e.core === "ts" ? "ts" : "wasm"
	});
	let C = !0, w = () => {
		if (!C) return;
		let e = d;
		e.requestVideoFrameCallback ? e.requestVideoFrameCallback((e, t) => T(t?.captureTime ?? e)) : requestAnimationFrame(() => T(performance.now()));
	}, T = (e) => {
		if (!C) return;
		let t = performance.now();
		S.offer(e > 0 && e <= t + 1 ? e : t), w();
	};
	return w(), {
		info: {
			width: f,
			height: p,
			camera: {
				width: d.videoWidth,
				height: d.videoHeight,
				fps: m?.frameRate ?? null
			},
			imu: c?.info.api ?? "none"
		},
		onFrame(e) {
			return g.add(e), () => g.delete(e);
		},
		onGyro(e) {
			return i.add(e), () => i.delete(e);
		},
		onError(e) {
			return _.add(e), () => _.delete(e);
		},
		stats: () => S.stats(),
		reset: () => x({ type: "reset" }),
		stop() {
			C && (C = !1, g.clear(), i.clear(), _.clear(), h.terminate(), c?.stop(), l && u.getTracks().forEach((e) => e.stop()));
		}
	};
}
// ../../prototypes/marker-core/node_modules/js-aruco2/src/cv.js
var q = {};
(function() {
	var e = e || {};
	this.CV = e, e.Image = function(e, t, n) {
		this.width = e || 0, this.height = t || 0, this.data = n || [];
	}, e.grayscale = function(e, t) {
		for (var n = e.data, r = t.data, i = n.length, a = 0, o = 0; a < i; a += 4) r[o++] = n[a] * .299 + n[a + 1] * .587 + n[a + 2] * .114 + .5 & 255;
		return t.width = e.width, t.height = e.height, t;
	}, e.threshold = function(e, t, n) {
		for (var r = e.data, i = t.data, a = r.length, o = [], s = 0; s < 256; ++s) o[s] = s <= n ? 0 : 255;
		for (s = 0; s < a; ++s) i[s] = o[r[s]];
		return t.width = e.width, t.height = e.height, t;
	}, e.adaptiveThreshold = function(t, n, r, i) {
		var a = t.data, o = n.data, s = a.length, c = [], l;
		for (e.stackBoxBlur(t, n, r), l = 0; l < 768; ++l) c[l] = l - 255 <= -i ? 255 : 0;
		for (l = 0; l < s; ++l) o[l] = c[a[l] - o[l] + 255];
		return n.width = t.width, n.height = t.height, n;
	}, e.otsu = function(e) {
		for (var t = e.data, n = t.length, r = [], i = 0, a = 0, o = 0, s = 0, c = 0, l = 0, u, d, f = 0; f < 256; ++f) r[f] = 0;
		for (f = 0; f < n; ++f) r[t[f]]++;
		for (f = 0; f < 256; ++f) a += r[f] * f;
		for (f = 0; f < 256; ++f) if (s += r[f], s !== 0) {
			if (c = n - s, c === 0) break;
			o += r[f] * f, u = o / s - (a - o) / c, d = s * c * u * u, d > l && (l = d, i = f);
		}
		return i;
	}, e.stackBoxBlurMult = [
		1,
		171,
		205,
		293,
		57,
		373,
		79,
		137,
		241,
		27,
		391,
		357,
		41,
		19,
		283,
		265
	], e.stackBoxBlurShift = [
		0,
		9,
		10,
		11,
		9,
		12,
		10,
		11,
		12,
		9,
		13,
		13,
		10,
		9,
		13,
		13
	], e.BlurStack = function() {
		this.color = 0, this.next = null;
	}, e.stackBoxBlur = function(t, n, r) {
		for (var i = t.data, a = n.data, o = t.height, s = t.width, c = o - 1, l = s - 1, u = r + r + 1, d = r + 1, f = e.stackBoxBlurMult[r], p = e.stackBoxBlurShift[r], m = h = new e.BlurStack(), h, g, _, v, y, b, x, S, C = 1; C < u; ++C) m = m.next = new e.BlurStack();
		for (m.next = h, v = 0, S = 0; S < o; ++S) {
			for (y = v, g = i[v], _ = d * g, m = h, C = 0; C < d; ++C) m.color = g, m = m.next;
			for (C = 1; C < d; ++C) m.color = i[v + C], _ += m.color, m = m.next;
			for (m = h, x = 0; x < s; ++x) a[v++] = _ * f >>> p, b = x + d, b = y + (b < l ? b : l), _ -= m.color - i[b], m.color = i[b], m = m.next;
		}
		for (x = 0; x < s; ++x) {
			for (v = x, y = v + s, g = a[v], _ = d * g, m = h, C = 0; C < d; ++C) m.color = g, m = m.next;
			for (C = 1; C < d; ++C) m.color = a[y], _ += m.color, m = m.next, y += s;
			for (m = h, S = 0; S < o; ++S) a[v] = _ * f >>> p, b = S + d, b = x + (b < c ? b : c) * s, _ -= m.color - a[b], m.color = a[b], m = m.next, v += s;
		}
		return n;
	}, e.gaussianBlur = function(t, n, r, i) {
		var a = e.gaussianKernel(i);
		return n.width = t.width, n.height = t.height, r.width = t.width, r.height = t.height, e.gaussianBlurFilter(t, r, a, !0), e.gaussianBlurFilter(r, n, a, !1), n;
	}, e.gaussianBlurFilter = function(e, t, n, r) {
		for (var i = e.data, a = t.data, o = e.height, s = e.width, c = 0, l = n.length >> 1, u, d, f = 0, p, m; f < o; ++f) for (p = 0; p < s; ++p) {
			for (d = 0, m = -l; m <= l; ++m) r ? (u = c + m, (p + m < 0 || p + m >= s) && (u = c)) : (u = c + m * s, (f + m < 0 || f + m >= o) && (u = c)), d += n[l + m] * i[u];
			a[c++] = r ? d : d + .5 & 255;
		}
		return t;
	}, e.gaussianKernel = function(e) {
		var t = [
			[1],
			[
				.25,
				.5,
				.25
			],
			[
				.0625,
				.25,
				.375,
				.25,
				.0625
			],
			[
				.03125,
				.109375,
				.21875,
				.28125,
				.21875,
				.109375,
				.03125
			]
		], n = [], r, i, a, o, s, c;
		if (e <= 7 && e % 2 == 1) n = t[e >> 1];
		else {
			for (r = (e - 1) * .5, i = .8 + .3 * (r - 1), a = -.5 / (i * i), o = 0, c = 0; c < e; ++c) s = c - r, o += n[c] = Math.exp(a * s * s);
			for (o = 1 / o, c = 0; c < e; ++c) n[c] *= o;
		}
		return n;
	}, e.findContours = function(t, n) {
		for (var r = t.width, i = t.height, a = [], o = e.binaryBorder(t, n), s = e.neighborhoodDeltas(r + 2), c = r + 3, l, u = 1, d, f, p = 0, m; p < i; ++p, c += 2) for (m = 0; m < r; ++m, ++c) l = o[c], l !== 0 && (d = f = !1, l === 1 && o[c - 1] === 0 ? d = !0 : l >= 1 && o[c + 1] === 0 && (f = !0), (d || f) && (++u, a.push(e.borderFollowing(o, c, u, {
			x: m,
			y: p
		}, f, s))));
		return a;
	}, e.borderFollowing = function(t, n, r, i, a, o) {
		var s = [], c, l, u, d, f;
		s.hole = a, d = f = a ? 0 : 4;
		do
			if (d = d - 1 & 7, c = n + o[d], t[c] !== 0) break;
		while (d !== f);
		if (d === f) t[n] = -r, s.push({
			x: i.x,
			y: i.y
		});
		else for (l = n, d ^ 4;;) {
			f = d;
			do
				u = l + o[++d];
			while (t[u] === 0);
			if (d &= 7, d - 1 >>> 0 < f >>> 0 ? t[l] = -r : t[l] === 1 && (t[l] = r), s.push({
				x: i.x,
				y: i.y
			}), i.x += e.neighborhood[d][0], i.y += e.neighborhood[d][1], u === n && l === c) break;
			l = u, d = d + 4 & 7;
		}
		return s;
	}, e.neighborhood = [
		[1, 0],
		[1, -1],
		[0, -1],
		[-1, -1],
		[-1, 0],
		[-1, 1],
		[0, 1],
		[1, 1]
	], e.neighborhoodDeltas = function(t) {
		for (var n = [], r = e.neighborhood.length, i = 0; i < r; ++i) n[i] = e.neighborhood[i][0] + e.neighborhood[i][1] * t;
		return n.concat(n);
	}, e.approxPolyDP = function(e, t) {
		var n = {
			start_index: 0,
			end_index: 0
		}, r = {
			start_index: 0,
			end_index: 0
		}, i = [], a = [], o = e.length, s, c, l, u, d, f, p, m, h, g, _;
		for (t *= t, _ = 0, h = 0; h < 3; ++h) for (d = 0, _ = (_ + r.start_index) % o, c = e[_], ++_ === o && (_ = 0), g = 1; g < o; ++g) s = e[_], ++_ === o && (_ = 0), p = s.x - c.x, m = s.y - c.y, u = p * p + m * m, u > d && (d = u, r.start_index = g);
		for (d <= t ? i.push({
			x: c.x,
			y: c.y
		}) : (n.start_index = _, n.end_index = r.start_index += n.start_index, r.start_index -= r.start_index >= o ? o : 0, r.end_index = n.start_index, r.end_index < r.start_index && (r.end_index += o), a.push({
			start_index: r.start_index,
			end_index: r.end_index
		}), a.push({
			start_index: n.start_index,
			end_index: n.end_index
		})); a.length !== 0;) {
			if (n = a.pop(), l = e[n.end_index % o], c = e[_ = n.start_index % o], ++_ === o && (_ = 0), n.end_index <= n.start_index + 1) f = !0;
			else {
				for (d = 0, p = l.x - c.x, m = l.y - c.y, h = n.start_index + 1; h < n.end_index; ++h) s = e[_], ++_ === o && (_ = 0), u = Math.abs((s.y - c.y) * p - (s.x - c.x) * m), u > d && (d = u, r.start_index = h);
				f = d * d <= t * (p * p + m * m);
			}
			f ? i.push({
				x: c.x,
				y: c.y
			}) : (r.end_index = n.end_index, n.end_index = r.start_index, a.push({
				start_index: r.start_index,
				end_index: r.end_index
			}), a.push({
				start_index: n.start_index,
				end_index: n.end_index
			}));
		}
		return i;
	}, e.warp = function(t, n, r, i) {
		for (var a = t.data, o = n.data, s = t.width, c = t.height, l = 0, u, d, f, p, m, h, g, _, v, y, b, x, S = e.getPerspectiveTransform(r, i - 1), C = S[8], w = S[2], T = S[5], E, D, O, k, A, j = 0, M; j < i; ++j) for (C += S[7], w += S[1], T += S[4], E = C, D = w, O = T, M = 0; M < i; ++M) E += S[6], D += S[0], O += S[3], k = D / E, A = O / E, u = k >>> 0, d = u === s - 1 ? u : u + 1, f = k - u, p = 1 - f, m = A >>> 0, h = m === c - 1 ? m : m + 1, g = A - m, _ = 1 - g, v = y = m * s, b = x = h * s, o[l++] = _ * (p * a[v + u] + f * a[y + d]) + g * (p * a[b + u] + f * a[x + d]) & 255;
		return n.width = i, n.height = i, n;
	}, e.getPerspectiveTransform = function(t, n) {
		var r = e.square2quad(t);
		return r[0] /= n, r[1] /= n, r[3] /= n, r[4] /= n, r[6] /= n, r[7] /= n, r;
	}, e.square2quad = function(e) {
		var t = [], n = e[0].x - e[1].x + e[2].x - e[3].x, r = e[0].y - e[1].y + e[2].y - e[3].y, i, a, o, s, c;
		return n === 0 && r === 0 ? (t[0] = e[1].x - e[0].x, t[1] = e[2].x - e[1].x, t[2] = e[0].x, t[3] = e[1].y - e[0].y, t[4] = e[2].y - e[1].y, t[5] = e[0].y, t[6] = 0, t[7] = 0, t[8] = 1) : (i = e[1].x - e[2].x, a = e[3].x - e[2].x, o = e[1].y - e[2].y, s = e[3].y - e[2].y, c = i * s - a * o, t[6] = (n * s - a * r) / c, t[7] = (i * r - n * o) / c, t[8] = 1, t[0] = e[1].x - e[0].x + t[6] * e[1].x, t[1] = e[3].x - e[0].x + t[7] * e[3].x, t[2] = e[0].x, t[3] = e[1].y - e[0].y + t[6] * e[1].y, t[4] = e[3].y - e[0].y + t[7] * e[3].y, t[5] = e[0].y), t;
	}, e.isContourConvex = function(e) {
		var t = 0, n = !0, r = e.length, i = 0, a = 0, o, s = e[r - 1], c, l, u, d, f, p;
		for (o = e[0], u = o.x - s.x, d = o.y - s.y; i < r; ++i) {
			if (++a === r && (a = 0), s = o, o = e[a], f = o.x - s.x, p = o.y - s.y, c = f * d, l = p * u, t |= l > c ? 1 : l < c ? 2 : 3, t === 3) {
				n = !1;
				break;
			}
			u = f, d = p;
		}
		return n;
	}, e.perimeter = function(e) {
		for (var t = e.length, n = 0, r = t - 1, i = 0, a, o; n < t; r = n++) a = e[n].x - e[r].x, o = e[n].y - e[r].y, i += Math.sqrt(a * a + o * o);
		return i;
	}, e.minEdgeLength = function(e) {
		for (var t = e.length, n = 0, r = t - 1, i = 1e400, a, o, s; n < t; r = n++) o = e[n].x - e[r].x, s = e[n].y - e[r].y, a = o * o + s * s, a < i && (i = a);
		return Math.sqrt(i);
	}, e.countNonZero = function(e, t) {
		for (var n = e.data, r = t.height, i = t.width, a = t.x + t.y * e.width, o = e.width - i, s = 0, c = 0, l; c < r; ++c) {
			for (l = 0; l < i; ++l) n[a++] !== 0 && ++s;
			a += o;
		}
		return s;
	}, e.binaryBorder = function(e, t) {
		for (var n = e.data, r = e.height, i = e.width, a = 0, o = 0, s, c = -2; c < i; ++c) t[o++] = 0;
		for (s = 0; s < r; ++s) {
			for (t[o++] = 0, c = 0; c < i; ++c) t[o++] = n[a++] === 0 ? 0 : 1;
			t[o++] = 0;
		}
		for (c = -2; c < i; ++c) t[o++] = 0;
		return t;
	};
}).call(q);
// ../../prototypes/marker-core/node_modules/js-aruco2/src/aruco.js
var J = {};
(function() {
	var e = {}, t = q.CV;
	this.AR = e, e.DICTIONARIES = {
		ARUCO: {
			nBits: 25,
			tau: 3,
			codeList: [
				17318416,
				17318423,
				17318409,
				17318414,
				17318640,
				17318647,
				17318633,
				17318638,
				17318192,
				17318199,
				17318185,
				17318190,
				17318352,
				17318359,
				17318345,
				17318350,
				17325584,
				17325591,
				17325577,
				17325582,
				17325808,
				17325815,
				17325801,
				17325806,
				17325360,
				17325367,
				17325353,
				17325358,
				17325520,
				17325527,
				17325513,
				17325518,
				17311248,
				17311255,
				17311241,
				17311246,
				17311472,
				17311479,
				17311465,
				17311470,
				17311024,
				17311031,
				17311017,
				17311022,
				17311184,
				17311191,
				17311177,
				17311182,
				17316368,
				17316375,
				17316361,
				17316366,
				17316592,
				17316599,
				17316585,
				17316590,
				17316144,
				17316151,
				17316137,
				17316142,
				17316304,
				17316311,
				17316297,
				17316302,
				17547792,
				17547799,
				17547785,
				17547790,
				17548016,
				17548023,
				17548009,
				17548014,
				17547568,
				17547575,
				17547561,
				17547566,
				17547728,
				17547735,
				17547721,
				17547726,
				17554960,
				17554967,
				17554953,
				17554958,
				17555184,
				17555191,
				17555177,
				17555182,
				17554736,
				17554743,
				17554729,
				17554734,
				17554896,
				17554903,
				17554889,
				17554894,
				17540624,
				17540631,
				17540617,
				17540622,
				17540848,
				17540855,
				17540841,
				17540846,
				17540400,
				17540407,
				17540393,
				17540398,
				17540560,
				17540567,
				17540553,
				17540558,
				17545744,
				17545751,
				17545737,
				17545742,
				17545968,
				17545975,
				17545961,
				17545966,
				17545520,
				17545527,
				17545513,
				17545518,
				17545680,
				17545687,
				17545673,
				17545678,
				17089040,
				17089047,
				17089033,
				17089038,
				17089264,
				17089271,
				17089257,
				17089262,
				17088816,
				17088823,
				17088809,
				17088814,
				17088976,
				17088983,
				17088969,
				17088974,
				17096208,
				17096215,
				17096201,
				17096206,
				17096432,
				17096439,
				17096425,
				17096430,
				17095984,
				17095991,
				17095977,
				17095982,
				17096144,
				17096151,
				17096137,
				17096142,
				17081872,
				17081879,
				17081865,
				17081870,
				17082096,
				17082103,
				17082089,
				17082094,
				17081648,
				17081655,
				17081641,
				17081646,
				17081808,
				17081815,
				17081801,
				17081806,
				17086992,
				17086999,
				17086985,
				17086990,
				17087216,
				17087223,
				17087209,
				17087214,
				17086768,
				17086775,
				17086761,
				17086766,
				17086928,
				17086935,
				17086921,
				17086926,
				17252880,
				17252887,
				17252873,
				17252878,
				17253104,
				17253111,
				17253097,
				17253102,
				17252656,
				17252663,
				17252649,
				17252654,
				17252816,
				17252823,
				17252809,
				17252814,
				17260048,
				17260055,
				17260041,
				17260046,
				17260272,
				17260279,
				17260265,
				17260270,
				17259824,
				17259831,
				17259817,
				17259822,
				17259984,
				17259991,
				17259977,
				17259982,
				17245712,
				17245719,
				17245705,
				17245710,
				17245936,
				17245943,
				17245929,
				17245934,
				17245488,
				17245495,
				17245481,
				17245486,
				17245648,
				17245655,
				17245641,
				17245646,
				17250832,
				17250839,
				17250825,
				17250830,
				17251056,
				17251063,
				17251049,
				17251054,
				17250608,
				17250615,
				17250601,
				17250606,
				17250768,
				17250775,
				17250761,
				17250766,
				24658448,
				24658455,
				24658441,
				24658446,
				24658672,
				24658679,
				24658665,
				24658670,
				24658224,
				24658231,
				24658217,
				24658222,
				24658384,
				24658391,
				24658377,
				24658382,
				24665616,
				24665623,
				24665609,
				24665614,
				24665840,
				24665847,
				24665833,
				24665838,
				24665392,
				24665399,
				24665385,
				24665390,
				24665552,
				24665559,
				24665545,
				24665550,
				24651280,
				24651287,
				24651273,
				24651278,
				24651504,
				24651511,
				24651497,
				24651502,
				24651056,
				24651063,
				24651049,
				24651054,
				24651216,
				24651223,
				24651209,
				24651214,
				24656400,
				24656407,
				24656393,
				24656398,
				24656624,
				24656631,
				24656617,
				24656622,
				24656176,
				24656183,
				24656169,
				24656174,
				24656336,
				24656343,
				24656329,
				24656334,
				24887824,
				24887831,
				24887817,
				24887822,
				24888048,
				24888055,
				24888041,
				24888046,
				24887600,
				24887607,
				24887593,
				24887598,
				24887760,
				24887767,
				24887753,
				24887758,
				24894992,
				24894999,
				24894985,
				24894990,
				24895216,
				24895223,
				24895209,
				24895214,
				24894768,
				24894775,
				24894761,
				24894766,
				24894928,
				24894935,
				24894921,
				24894926,
				24880656,
				24880663,
				24880649,
				24880654,
				24880880,
				24880887,
				24880873,
				24880878,
				24880432,
				24880439,
				24880425,
				24880430,
				24880592,
				24880599,
				24880585,
				24880590,
				24885776,
				24885783,
				24885769,
				24885774,
				24886e3,
				24886007,
				24885993,
				24885998,
				24885552,
				24885559,
				24885545,
				24885550,
				24885712,
				24885719,
				24885705,
				24885710,
				24429072,
				24429079,
				24429065,
				24429070,
				24429296,
				24429303,
				24429289,
				24429294,
				24428848,
				24428855,
				24428841,
				24428846,
				24429008,
				24429015,
				24429001,
				24429006,
				24436240,
				24436247,
				24436233,
				24436238,
				24436464,
				24436471,
				24436457,
				24436462,
				24436016,
				24436023,
				24436009,
				24436014,
				24436176,
				24436183,
				24436169,
				24436174,
				24421904,
				24421911,
				24421897,
				24421902,
				24422128,
				24422135,
				24422121,
				24422126,
				24421680,
				24421687,
				24421673,
				24421678,
				24421840,
				24421847,
				24421833,
				24421838,
				24427024,
				24427031,
				24427017,
				24427022,
				24427248,
				24427255,
				24427241,
				24427246,
				24426800,
				24426807,
				24426793,
				24426798,
				24426960,
				24426967,
				24426953,
				24426958,
				24592912,
				24592919,
				24592905,
				24592910,
				24593136,
				24593143,
				24593129,
				24593134,
				24592688,
				24592695,
				24592681,
				24592686,
				24592848,
				24592855,
				24592841,
				24592846,
				24600080,
				24600087,
				24600073,
				24600078,
				24600304,
				24600311,
				24600297,
				24600302,
				24599856,
				24599863,
				24599849,
				24599854,
				24600016,
				24600023,
				24600009,
				24600014,
				24585744,
				24585751,
				24585737,
				24585742,
				24585968,
				24585975,
				24585961,
				24585966,
				24585520,
				24585527,
				24585513,
				24585518,
				24585680,
				24585687,
				24585673,
				24585678,
				24590864,
				24590871,
				24590857,
				24590862,
				24591088,
				24591095,
				24591081,
				24591086,
				24590640,
				24590647,
				24590633,
				24590638,
				24590800,
				24590807,
				24590793,
				24590798,
				9978384,
				9978391,
				9978377,
				9978382,
				9978608,
				9978615,
				9978601,
				9978606,
				9978160,
				9978167,
				9978153,
				9978158,
				9978320,
				9978327,
				9978313,
				9978318,
				9985552,
				9985559,
				9985545,
				9985550,
				9985776,
				9985783,
				9985769,
				9985774,
				9985328,
				9985335,
				9985321,
				9985326,
				9985488,
				9985495,
				9985481,
				9985486,
				9971216,
				9971223,
				9971209,
				9971214,
				9971440,
				9971447,
				9971433,
				9971438,
				9970992,
				9970999,
				9970985,
				9970990,
				9971152,
				9971159,
				9971145,
				9971150,
				9976336,
				9976343,
				9976329,
				9976334,
				9976560,
				9976567,
				9976553,
				9976558,
				9976112,
				9976119,
				9976105,
				9976110,
				9976272,
				9976279,
				9976265,
				9976270,
				0x9bc210,
				0x9bc217,
				0x9bc209,
				0x9bc20e,
				0x9bc2f0,
				0x9bc2f7,
				0x9bc2e9,
				0x9bc2ee,
				0x9bc130,
				0x9bc137,
				0x9bc129,
				0x9bc12e,
				0x9bc1d0,
				0x9bc1d7,
				0x9bc1c9,
				0x9bc1ce,
				0x9bde10,
				0x9bde17,
				0x9bde09,
				0x9bde0e,
				0x9bdef0,
				0x9bdef7,
				0x9bdee9,
				0x9bdeee,
				0x9bdd30,
				0x9bdd37,
				0x9bdd29,
				0x9bdd2e,
				0x9bddd0,
				0x9bddd7,
				0x9bddc9,
				0x9bddce,
				0x9ba610,
				0x9ba617,
				0x9ba609,
				0x9ba60e,
				0x9ba6f0,
				0x9ba6f7,
				0x9ba6e9,
				0x9ba6ee,
				0x9ba530,
				0x9ba537,
				0x9ba529,
				0x9ba52e,
				0x9ba5d0,
				0x9ba5d7,
				0x9ba5c9,
				0x9ba5ce,
				0x9bba10,
				0x9bba17,
				0x9bba09,
				0x9bba0e,
				0x9bbaf0,
				0x9bbaf7,
				0x9bbae9,
				0x9bbaee,
				0x9bb930,
				0x9bb937,
				0x9bb929,
				0x9bb92e,
				0x9bb9d0,
				0x9bb9d7,
				0x9bb9c9,
				0x9bb9ce,
				9749008,
				9749015,
				9749001,
				9749006,
				9749232,
				9749239,
				9749225,
				9749230,
				9748784,
				9748791,
				9748777,
				9748782,
				9748944,
				9748951,
				9748937,
				9748942,
				9756176,
				9756183,
				9756169,
				9756174,
				9756400,
				9756407,
				9756393,
				9756398,
				9755952,
				9755959,
				9755945,
				9755950,
				9756112,
				9756119,
				9756105,
				9756110,
				9741840,
				9741847,
				9741833,
				9741838,
				9742064,
				9742071,
				9742057,
				9742062,
				9741616,
				9741623,
				9741609,
				9741614,
				9741776,
				9741783,
				9741769,
				9741774,
				9746960,
				9746967,
				9746953,
				9746958,
				9747184,
				9747191,
				9747177,
				9747182,
				9746736,
				9746743,
				9746729,
				9746734,
				9746896,
				9746903,
				9746889,
				9746894,
				9912848,
				9912855,
				9912841,
				9912846,
				9913072,
				9913079,
				9913065,
				9913070,
				9912624,
				9912631,
				9912617,
				9912622,
				9912784,
				9912791,
				9912777,
				9912782,
				9920016,
				9920023,
				9920009,
				9920014,
				9920240,
				9920247,
				9920233,
				9920238,
				9919792,
				9919799,
				9919785,
				9919790,
				9919952,
				9919959,
				9919945,
				9919950,
				9905680,
				9905687,
				9905673,
				9905678,
				9905904,
				9905911,
				9905897,
				9905902,
				9905456,
				9905463,
				9905449,
				9905454,
				9905616,
				9905623,
				9905609,
				9905614,
				9910800,
				9910807,
				9910793,
				9910798,
				9911024,
				9911031,
				9911017,
				9911022,
				9910576,
				9910583,
				9910569,
				9910574,
				9910736,
				9910743,
				9910729,
				9910734,
				0xe84210,
				0xe84217,
				0xe84209,
				0xe8420e,
				0xe842f0,
				0xe842f7,
				0xe842e9,
				0xe842ee,
				0xe84130,
				0xe84137,
				0xe84129,
				0xe8412e,
				0xe841d0,
				0xe841d7,
				0xe841c9,
				0xe841ce,
				0xe85e10,
				0xe85e17,
				0xe85e09,
				0xe85e0e,
				0xe85ef0,
				0xe85ef7,
				0xe85ee9,
				0xe85eee,
				0xe85d30,
				0xe85d37,
				0xe85d29,
				0xe85d2e,
				0xe85dd0,
				0xe85dd7,
				0xe85dc9,
				0xe85dce,
				0xe82610,
				0xe82617,
				0xe82609,
				0xe8260e,
				0xe826f0,
				0xe826f7,
				0xe826e9,
				0xe826ee,
				0xe82530,
				0xe82537,
				0xe82529,
				0xe8252e,
				0xe825d0,
				0xe825d7,
				0xe825c9,
				0xe825ce,
				0xe83a10,
				0xe83a17,
				0xe83a09,
				0xe83a0e,
				0xe83af0,
				0xe83af7,
				0xe83ae9,
				0xe83aee,
				0xe83930,
				0xe83937,
				0xe83929,
				0xe8392e,
				0xe839d0,
				0xe839d7,
				0xe839c9,
				0xe839ce,
				0xebc210,
				0xebc217,
				0xebc209,
				0xebc20e,
				0xebc2f0,
				0xebc2f7,
				0xebc2e9,
				0xebc2ee,
				0xebc130,
				0xebc137,
				0xebc129,
				0xebc12e,
				0xebc1d0,
				0xebc1d7,
				0xebc1c9,
				0xebc1ce,
				0xebde10,
				0xebde17,
				0xebde09,
				0xebde0e,
				0xebdef0,
				0xebdef7,
				0xebdee9,
				0xebdeee,
				0xebdd30,
				0xebdd37,
				0xebdd29,
				0xebdd2e,
				0xebddd0,
				0xebddd7,
				0xebddc9,
				0xebddce,
				0xeba610,
				0xeba617,
				0xeba609,
				0xeba60e,
				0xeba6f0,
				0xeba6f7,
				0xeba6e9,
				0xeba6ee,
				0xeba530,
				0xeba537,
				0xeba529,
				0xeba52e,
				0xeba5d0,
				0xeba5d7,
				0xeba5c9,
				0xeba5ce,
				0xebba10,
				0xebba17,
				0xebba09,
				0xebba0e,
				0xebbaf0,
				0xebbaf7,
				0xebbae9,
				0xebbaee,
				0xebb930,
				0xebb937,
				0xebb929,
				0xebb92e,
				0xebb9d0,
				0xebb9d7,
				0xebb9c9,
				0xebb9ce,
				0xe4c210,
				0xe4c217,
				0xe4c209,
				0xe4c20e,
				0xe4c2f0,
				0xe4c2f7,
				0xe4c2e9,
				0xe4c2ee,
				0xe4c130,
				0xe4c137,
				0xe4c129,
				0xe4c12e,
				0xe4c1d0,
				0xe4c1d7,
				0xe4c1c9,
				0xe4c1ce,
				0xe4de10,
				0xe4de17,
				0xe4de09,
				0xe4de0e,
				0xe4def0,
				0xe4def7,
				0xe4dee9,
				0xe4deee,
				0xe4dd30,
				0xe4dd37,
				0xe4dd29,
				0xe4dd2e,
				0xe4ddd0,
				0xe4ddd7,
				0xe4ddc9,
				0xe4ddce,
				0xe4a610,
				0xe4a617,
				0xe4a609,
				0xe4a60e,
				0xe4a6f0,
				0xe4a6f7,
				0xe4a6e9,
				0xe4a6ee,
				0xe4a530,
				0xe4a537,
				0xe4a529,
				0xe4a52e,
				0xe4a5d0,
				0xe4a5d7,
				0xe4a5c9,
				0xe4a5ce,
				0xe4ba10,
				0xe4ba17,
				0xe4ba09,
				0xe4ba0e,
				0xe4baf0,
				0xe4baf7,
				0xe4bae9,
				0xe4baee,
				0xe4b930,
				0xe4b937,
				0xe4b929,
				0xe4b92e,
				0xe4b9d0,
				0xe4b9d7,
				0xe4b9c9,
				0xe4b9ce,
				0xe74210,
				0xe74217,
				0xe74209,
				0xe7420e,
				0xe742f0,
				0xe742f7,
				0xe742e9,
				0xe742ee,
				0xe74130,
				0xe74137,
				0xe74129,
				0xe7412e,
				0xe741d0,
				0xe741d7,
				0xe741c9,
				0xe741ce,
				0xe75e10,
				0xe75e17,
				0xe75e09,
				0xe75e0e,
				0xe75ef0,
				0xe75ef7,
				0xe75ee9,
				0xe75eee,
				0xe75d30,
				0xe75d37,
				0xe75d29,
				0xe75d2e,
				0xe75dd0,
				0xe75dd7,
				0xe75dc9,
				0xe75dce,
				0xe72610,
				0xe72617,
				0xe72609,
				0xe7260e,
				0xe726f0,
				0xe726f7,
				0xe726e9,
				0xe726ee,
				0xe72530,
				0xe72537,
				0xe72529,
				0xe7252e,
				0xe725d0,
				0xe725d7,
				0xe725c9,
				0xe725ce,
				0xe73a10,
				0xe73a17,
				0xe73a09,
				0xe73a0e,
				0xe73af0,
				0xe73af7,
				0xe73ae9,
				0xe73aee,
				0xe73930,
				0xe73937,
				0xe73929,
				0xe7392e,
				0xe739d0,
				0xe739d7,
				0xe739c9
			]
		},
		ARUCO_MIP_36h12: {
			nBits: 36,
			tau: 12,
			codeList: [
				0xd2b63a09d,
				0x6001134e5,
				4839161458,
				0xff8ad6cb4,
				0x85da9bc49,
				0xb461afe9c,
				0x6db51fe13,
				0x5248c541f,
				0x8f34503,
				0x8ea462ece,
				0xeac2be76d,
				7237360708,
				0xb48a49f27,
				0x2e4e1283b,
				0x78b1f2fa8,
				0x27d34f57e,
				0x89222fff1,
				0x4c1669406,
				0xbf49b3511,
				0xdc191cd5d,
				4789649285,
				6074601013,
				0xe29f27eff,
				0x428d8ae0c,
				0x90d548477,
				9422290067,
				0xc3b0c3dfc,
				0x424bccc9,
				0x2a081d630,
				0x762743d96,
				0xd0645bf19,
				0xf38d7fd60,
				0xc6cbf9a10,
				0x3c1be7c65,
				0x276f75e63,
				0x4490a3f63,
				0xda60acd52,
				0x3cc68df59,
				0xab46f9dae,
				0x88d533d78,
				0xb6d62ec21,
				0xb3c02b646,
				9367376904,
				0xac5f5770a,
				0xaaa993f66,
				0x4caa07c8d,
				0x5c9b4f7b0,
				0xaa9ef0e05,
				0x705c5750,
				0xac81f545e,
				0x735b91e74,
				0x8cc35cee4,
				0xe44694d04,
				0xb5e121de0,
				0x261017d0f,
				0xf1d439eb5,
				0xa1a33ac96,
				6254111746,
				8290563862,
				0x8b1c5ece9,
				0x6a05b0c6a,
				0xd0568dfc,
				6758227551,
				7209929928,
				0xcfec87f00,
				0xd0b9dde7a,
				0x88dcef81e,
				0x445681cb9,
				0xdbb2ffc83,
				0xa48d96df1,
				0xb72cc2e7d,
				0xc295b53f,
				0xf49832704,
				0x9968edc29,
				0x9e4e1af85,
				0x8683e2d1b,
				0x810b45c04,
				0x6ac44bfe2,
				0x645346615,
				0x3990bd598,
				7682723690,
				0xc26729d65,
				0x83993f795,
				0x3ac05ac5d,
				0x357adff3b,
				0xd5c05565,
				0x2f547ef44,
				0x86c115041,
				0x640fd9e5f,
				0xce08bbcf7,
				4458230846,
				0xc21435c92,
				0x35b4dfce4,
				0x459752cf2,
				0xec915b82c,
				0x51881eed0,
				0x2dda7dc97,
				0x2e0142144,
				0x42e890f99,
				0x9a8856527,
				0x8e80d9d80,
				0x891cbcf34,
				0x25dd82410,
				9551813940,
				0x8fe8f0c70,
				0x94106a970,
				0x82609b40c,
				0xfc9caf36,
				0x688181d11,
				0x718613c08,
				0xf1ab7629,
				0xa357bfc18,
				0x4c03b7a46,
				8671648998,
				0xad6300d37,
				0x84cc4cd09,
				0x42160e5c4,
				0x87d2adfa8,
				0x7850e7749,
				0x4e750fc7c,
				0xbf2e5dfda,
				0xd88324da5,
				9474224e3,
				0x378204514,
				0xabdf2ad53,
				0x365e78ef9,
				0x49caa6ca2,
				0x3c39ddf3,
				0xc68c5385d,
				0x5bfcbbf67,
				0x623241e21,
				0xabc90d5cc,
				0x388c6fe85,
				0xda0e2d62d,
				4434812905,
				0x4d46efd6b,
				0x76ea12d61,
				0x9db377d3d,
				0xeed0efa71,
				0xe6ec3ae2f,
				0x441faee83,
				0xba19c8ff5,
				0x313035eab,
				0x6ce8f7625,
				0x880dab58d,
				0x8d3409e0d,
				0x2be92ee21,
				0xd60302c6c,
				0x469ffc724,
				0x87eebeed3,
				0x42587ef7a,
				0x7a8cc4e52,
				0x76a437650,
				0x999e41ef4,
				0x7d0969e42,
				0xc02baf46b,
				0x9259f3e47,
				8882101696,
				0x9f2de4d84,
				0xeffac29,
				0x7b371ff8c,
				0x668339da9,
				0xd010aee3f,
				7734342848,
				0x95070fc3b,
				0xf84c9a770,
				0x38f863d76,
				0x3646ff045,
				0xce1b96412,
				0x7a5d45da8,
				5603651436,
				0x5e95abfd8,
				0xb2e9cb729,
				918846935,
				0xb8ee97c6b,
				0xe9e8f657,
				0xd4ad2ef1a,
				0x8811c7f32,
				0x47bde7c31,
				0x3adadfb64,
				0x6e5b28574,
				0x33e67cd91,
				0x2ab9fdd2d,
				0x8afa67f2b,
				0xe6a28fc5e,
				0x72049cdbd,
				0xae65dac12,
				4917445926,
				4439324737,
				0xe2f096ee0,
				0xb0caee573,
				0xfd6677e86,
				0x444b3f518,
				0xbe8b3a56a,
				0x680a75cfc,
				0xac02baea8,
				0x97d815e1c,
				7855435272,
				7001299726,
				0xe658a8d81,
				0xa3868efa7,
				0x3668a9673,
				0xe8fc53d85,
				0x2e2b7edd5,
				0x8b2470f13,
				0xf69795f32,
				0x4589ffc8e,
				0x2e2080c9c,
				0x64265f7d,
				0x3d714dd10,
				6059486961,
				0x3e67f2f49,
				0x5041dad63,
				7001355285,
				0x64c18c742,
				0xa72eec35,
				8337874016,
				0xa9559bc67,
				0xf32911d0d,
				9060569084,
				0xe01cef5b0,
				0x4e23a3520,
				0xaa4f04e49,
				0xe1c4fcc43,
				8739419880,
				0x8486774a5,
				0x9e98c7558,
				0x2c59fb7dc,
				0x9446a4613,
				0x8292dcc2e,
				81139249,
				0xd05527809,
				0xa0163852d,
				0x8f657f639,
				0xcca6c3e37,
				0xcb136bc7a,
				0xfc5a83e53,
				0x9aa44fc30,
				0xbdec1bd3c,
				0xe020b9f7c,
				0x4b8f35fb0,
				0xb8165f637,
				0x33dc88d69,
				4465851981,
				0xc8cb5ff53,
				0xde259ff6b,
				0x46d070dd4,
				0x32d3b9741,
				0x7075f1c04,
				0x4d58dbea0
			]
		}
	}, e.Dictionary = function(e) {
		this.codes = {}, this.codeList = [], this.tau = 0, this._initialize(e);
	}, e.Dictionary.prototype._initialize = function(t) {
		this.codes = {}, this.codeList = [], this.tau = 0, this.nBits = 0, this.markSize = 0, this.dicName = t;
		var n = e.DICTIONARIES[t];
		if (!n) throw "The dictionary \"" + t + "\" is not recognized.";
		this.nBits = n.nBits, this.markSize = Math.sqrt(n.nBits) + 2;
		for (var r = 0; r < n.codeList.length; r++) {
			var i = null;
			if (typeof n.codeList[r] == "number" && (i = this._hex2bin(n.codeList[r], n.nBits)), typeof n.codeList[r] == "string" && (i = this._hex2bin(parseInt(n.codeList[r], 16), n.nBits)), Array.isArray(n.codeList[r]) && (i = this._bytes2bin(n.codeList[r], n.nBits)), i === null) throw "Invalid code " + r + " in dictionary " + t + ": " + JSON.stringify(n.codeList[r]);
			if (i.length != n.nBits) throw "The code " + r + " in dictionary " + t + " is not " + n.nBits + " bits long but " + i.length + ": " + i;
			this.codeList.push(i), this.codes[i] = { id: r };
		}
		this.tau = n.tau || this._calculateTau();
	}, e.Dictionary.prototype.find = function(e) {
		for (var t = "", n = 0, r; n < e.length; n++) {
			var i = e[n];
			for (r = 0; r < i.length; r++) t += i[r];
		}
		var a = this.codes[t];
		if (a) return {
			id: a.id,
			distance: 0
		};
		for (n = 0; n < this.codeList.length; n++) {
			var o = this.codeList[n], s = this._hammingDistance(t, o);
			this._hammingDistance(t, o) < this.tau && (!a || a.distance > s) && (a = {
				id: this.codes[o].id,
				distance: s
			});
		}
		return a;
	}, e.Dictionary.prototype._hex2bin = function(e, t) {
		return e.toString(2).padStart(t, "0");
	}, e.Dictionary.prototype._bytes2bin = function(e, t) {
		var n = "", r;
		for (r of e) n += r.toString(2).padStart(n.length + 8 > t ? t - n.length : 8, "0");
		return n;
	}, e.Dictionary.prototype._hammingDistance = function(e, t) {
		if (e.length != t.length) throw "Hamming distance calculation require inputs of the same length";
		for (var n = 0, r = 0; r < e.length; r++) e[r] !== t[r] && (n += 1);
		return n;
	}, e.Dictionary.prototype._calculateTau = function() {
		for (var e = Number.MAX_VALUE, t = 0; t < this.codeList.length; t++) for (var n = t + 1; n < this.codeList.length; n++) {
			var r = this._hammingDistance(this.codeList[t], this.codeList[n]);
			e = r < e ? r : e;
		}
		return e;
	}, e.Dictionary.prototype.generateSVG = function(e) {
		var t = this.codeList[e];
		if (t == null) throw "The id \"" + e + "\" is not valid for the dictionary \"" + this.dicName + "\". ID must be between 0 and " + (this.codeList.length - 1) + " included.";
		var n = this.markSize - 2, r = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 " + (n + 4) + " " + (n + 4) + "\">";
		r += "<rect x=\"0\" y=\"0\" width=\"" + (n + 4) + "\" height=\"" + (n + 4) + "\" fill=\"white\"/>", r += "<rect x=\"1\" y=\"1\" width=\"" + (n + 2) + "\" height=\"" + (n + 2) + "\" fill=\"black\"/>";
		for (var i = 0; i < n; i++) for (var a = 0; a < n; a++) t[i * n + a] == "1" && (r += "<rect x=\"" + (a + 2) + "\" y=\"" + (i + 2) + "\" width=\"1\" height=\"1\" fill=\"white\"/>");
		return r += "</svg>";
	}, e.Marker = function(e, t, n) {
		this.id = e, this.corners = t, this.hammingDistance = n;
	}, e.Detector = function(n) {
		n ||= {}, this.grey = new t.Image(), this.thres = new t.Image(), this.homography = new t.Image(), this.binary = [], this.contours = [], this.polys = [], this.candidates = [], n.dictionaryName = n.dictionaryName || "ARUCO_MIP_36h12", this.dictionary = new e.Dictionary(n.dictionaryName), this.dictionary.tau = n.maxHammingDistance == null ? this.dictionary.tau : n.maxHammingDistance;
	}, e.Detector.prototype.detectImage = function(e, t, n) {
		return this.detect({
			width: e,
			height: t,
			data: n
		});
	}, e.Detector.prototype.detectStreamInit = function(e, t, n) {
		this.streamConfig = {}, this.streamConfig.width = e, this.streamConfig.height = t, this.streamConfig.imageSize = e * t * 4, this.streamConfig.index = 0, this.streamConfig.imageData = new Uint8ClampedArray(this.streamConfig.imageSize), this.streamConfig.callback = n || function(e, t) {};
	}, e.Detector.prototype.detectStream = function(e) {
		for (var t = 0; t < e.length; t++) if (this.streamConfig.imageData[this.streamConfig.index] = e[t], this.streamConfig.index = (this.streamConfig.index + 1) % this.streamConfig.imageSize, this.streamConfig.index == 0) {
			var n = {
				width: this.streamConfig.width,
				height: this.streamConfig.height,
				data: this.streamConfig.imageData
			}, r = this.detect(n);
			this.streamConfig.callback(n, r);
		}
	}, e.Detector.prototype.detectMJPEGStreamInit = function(e, t, n, r) {
		this.mjpeg = {
			decoderFn: r,
			chunks: [],
			SOI: [255, 216],
			EOI: [255, 217]
		}, this.detectStreamInit(e, t, n);
	}, e.Detector.prototype.detectMJPEGStream = function(e) {
		var t = e.findIndex(function(e, t, n) {
			return this.mjpeg.EOI[0] == e && n.length > t + 1 && this.mjpeg.EOI[1] == n[t + 1];
		}), n = e.findIndex(function(e, t, n) {
			return this.mjpeg.SOI[0] == e && n.length > t + 1 && this.mjpeg.SOI[1] == n[t + 1];
		});
		if (t === -1) this.mjpeg.chunks.push(e);
		else {
			var r = e.slice(0, t + 2);
			if (r.length && this.mjpeg.chunks.push(r), this.mjpeg.chunks.length) {
				var i = this.mjpeg.chunks.flat(), a = this.mjpeg.decoderFn(i);
				this.detectStream(a);
			}
			this.mjpeg.chunks = [];
		}
		n > -1 && (this.mjpeg.chunks = [], this.mjpeg.chunks.push(e.slice(n)));
	}, e.Detector.prototype.detect = function(e) {
		return t.grayscale(e, this.grey), t.adaptiveThreshold(this.grey, this.thres, 2, 7), this.contours = t.findContours(this.thres, this.binary), this.candidates = this.findCandidates(this.contours, e.width * .01, .05, 10), this.candidates = this.clockwiseCorners(this.candidates), this.candidates = this.notTooNear(this.candidates, 10), this.findMarkers(this.grey, this.candidates, 49);
	}, e.Detector.prototype.findCandidates = function(e, n, r, i) {
		var a = [], o = e.length, s, c, l;
		for (this.polys = [], l = 0; l < o; ++l) s = e[l], s.length >= n && (c = t.approxPolyDP(s, s.length * r), this.polys.push(c), c.length === 4 && t.isContourConvex(c) && t.minEdgeLength(c) >= i && a.push(c));
		return a;
	}, e.Detector.prototype.clockwiseCorners = function(e) {
		for (var t = e.length, n, r, i, a, o, s = 0; s < t; ++s) n = e[s][1].x - e[s][0].x, i = e[s][1].y - e[s][0].y, r = e[s][2].x - e[s][0].x, a = e[s][2].y - e[s][0].y, n * a - i * r < 0 && (o = e[s][1], e[s][1] = e[s][3], e[s][3] = o);
		return e;
	}, e.Detector.prototype.notTooNear = function(e, n) {
		for (var r = [], i = e.length, a, o, s, c = 0, l, u; c < i; ++c) for (l = c + 1; l < i; ++l) {
			for (a = 0, u = 0; u < 4; ++u) o = e[c][u].x - e[l][u].x, s = e[c][u].y - e[l][u].y, a += o * o + s * s;
			a / 4 < n * n && (t.perimeter(e[c]) < t.perimeter(e[l]) ? e[c].tooNear = !0 : e[l].tooNear = !0);
		}
		for (c = 0; c < i; ++c) e[c].tooNear || r.push(e[c]);
		return r;
	}, e.Detector.prototype.findMarkers = function(e, n, r) {
		for (var i = [], a = n.length, o, s, c = 0; c < a; ++c) o = n[c], t.warp(e, this.homography, o, r), t.threshold(this.homography, this.homography, t.otsu(this.homography)), s = this.getMarker(this.homography, o), s && i.push(s);
		return i;
	}, e.Detector.prototype.getMarker = function(n, r) {
		for (var i = this.dictionary.markSize, a = n.width / i >>> 0, o = a * a >> 1, s = [], c = [], l, u, d = 0, f; d < i; ++d) for (u = d === 0 || i - 1 === d ? 1 : i - 1, f = 0; f < i; f += u) if (l = {
			x: f * a,
			y: d * a,
			width: a,
			height: a
		}, t.countNonZero(n, l) > o) return null;
		for (d = 0; d < i - 2; ++d) for (s[d] = [], f = 0; f < i - 2; ++f) l = {
			x: (f + 1) * a,
			y: (d + 1) * a,
			width: a,
			height: a
		}, s[d][f] = +(t.countNonZero(n, l) > o);
		c[0] = s;
		var p = null, m = 0;
		for (d = 0; d < 4; d++) {
			var h = this.dictionary.find(c[d]);
			if (h && (p === null || h.distance < p.distance) && (p = h, m = d, p.distance === 0)) break;
			c[d + 1] = this.rotate(c[d]);
		}
		return p ? new e.Marker(p.id, this.rotate2(r, 4 - m), p.distance) : null;
	}, e.Detector.prototype.rotate = function(e) {
		for (var t = [], n = e.length, r = 0, i; r < n; ++r) for (t[r] = [], i = 0; i < e[r].length; ++i) t[r][i] = e[e[r].length - i - 1][r];
		return t;
	}, e.Detector.prototype.rotate2 = function(e, t) {
		for (var n = [], r = e.length, i = 0; i < r; ++i) n[i] = e[(t + i) % r];
		return n;
	};
}).call(J);
// ../../prototypes/marker-core/src/detector.ts
var Y = "ARUCO_MIP_36h12", X = J.AR;
function Z(e) {
	return new X.Dictionary(Y).generateSVG(e);
}
// bundle/index.ts
var Q = "0.1.0";
export { Q as AR_MAP_WEB_BUNDLE, e as ArMapSdkError, o as IDENTITY_POSE, h as LOCAL_CONVENTION, C as MarkerSpatialSession, I as RenderPoseFilter, b as anchorPoseFromSession, s as composePose, r as finite, c as invertPose, i as isRigid, Z as markerSvg, a as normalizeAngle, m as poseFromEngine, p as poseToEngine, n as qMul, t as qRotate, A as quatExp, f as quatFromEngine, k as quatLog, d as quatToEngine, j as slerp, K as startVoTracking, u as vecFromEngine, l as vecToEngine, E as voCameraPose, T as voFrameSample };

