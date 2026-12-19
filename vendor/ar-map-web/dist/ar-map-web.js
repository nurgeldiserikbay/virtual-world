import { WorldTrackingMonitor as e, eighthWallWorldTracking as t, voWorldTracking as n, xrWorldTracking as r } from "./world-tracking.js";
import { _ as i, a, b as o, c as s, d as c, f as l, g as u, h as d, i as f, l as p, m, n as h, o as g, p as _, r as v, s as y, t as b, u as x, v as S, y as C } from "./light-shadow-C4eBfC5-.js";
import { a as w, c as T, i as E, n as D, o as O, r as k, s as A, t as j } from "./hand-occluder-B_wb52x8.js";
// src/sdk-types.ts
var M = class extends Error {
	code;
	retryable;
	constructor(e, t, n = !1, r) {
		super(t), this.code = e, this.retryable = n, this.name = "ArMapSdkError", r !== void 0 && (this.reason = r);
	}
};
// src/math.ts
function N(e, t) {
	let [n, r, i, a] = e, o = 2 * (r * t[2] - i * t[1]), s = 2 * (i * t[0] - n * t[2]), c = 2 * (n * t[1] - r * t[0]);
	return [
		t[0] + a * o + (r * c - i * s),
		t[1] + a * s + (i * o - n * c),
		t[2] + a * c + (n * s - r * o)
	];
}
function P(e, t) {
	let [n, r, i, a] = e, [o, s, c, l] = t;
	return [
		a * o + n * l + r * c - i * s,
		a * s - n * c + r * l + i * o,
		a * c + n * s - r * o + i * l,
		a * l - n * o - r * s - i * c
	];
}
var F = (e) => e.every(Number.isFinite);
function I(e, t = 1e-6) {
	return !e || e.t?.length !== 3 || e.q?.length !== 4 || !F(e.t) || !F(e.q) ? !1 : Math.abs(Math.hypot(...e.q) - 1) <= t;
}
function ee(e) {
	return e %= 2 * Math.PI, e <= -Math.PI ? e += 2 * Math.PI : e > Math.PI && (e -= 2 * Math.PI), e;
}
var te = {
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
function ne(e, t) {
	let n = N(e.q, t.t);
	return {
		t: [
			e.t[0] + n[0],
			e.t[1] + n[1],
			e.t[2] + n[2]
		],
		q: P(e.q, t.q)
	};
}
function re(e) {
	let t = [
		-e.q[0],
		-e.q[1],
		-e.q[2],
		e.q[3]
	], n = N(t, e.t);
	return {
		t: [
			-n[0],
			-n[1],
			-n[2]
		],
		q: t
	};
}
// src/engine-frames.ts
var ie = (e, t = "lh") => t === "rh" ? [
	e[0],
	e[1],
	e[2]
] : [
	e[0],
	e[1],
	-e[2]
], ae = ie, oe = (e, t = "lh") => t === "rh" ? [
	e[0],
	e[1],
	e[2],
	e[3]
] : [
	-e[0],
	-e[1],
	e[2],
	e[3]
], se = oe;
function ce(e, t = "lh") {
	if (!I(e)) throw RangeError("pose is not rigid (non-finite or non-unit quaternion)");
	return {
		t: ie(e.t, t),
		q: oe(e.q, t)
	};
}
var le = ce, ue = "ar-map/local-rh-y-up/v1", L = /^[A-Za-z0-9_-]{1,80}$/, de = /^[1-9][0-9]{0,18}(?![\s\S])/, fe = 9223372036854775807n;
function R(e) {
	return typeof e == "string" && de.test(e) && BigInt(e) <= fe;
}
function pe(e, t) {
	return R(e) && R(t) && BigInt(t) === BigInt(e) + 1n;
}
var me = /* @__PURE__ */ new Set([
	"idle",
	"syncing",
	"ready",
	"stale",
	"reset",
	"unauthorized",
	"closed"
]), he = /* @__PURE__ */ new Set([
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
function ge(e, t) {
	if (e.tracking !== "tracking" && e.tracking !== "limited") throw new M("TRACKING_LOST", "no current map pose");
	if (!I(t) || !I(e.pose)) throw new M("INVALID_ARGUMENT", "pose is not rigid");
	return ne(re(e.pose), t);
}
var _e = [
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
function ve() {
	let e = /* @__PURE__ */ new Uint8Array(8);
	return globalThis.crypto.getRandomValues(e), [...e].map((e) => e.toString(16).padStart(2, "0")).join("");
}
var ye = class {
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
	constructor(e) {
		let t = e.context;
		if (t) {
			if (![
				t.spaceId,
				t.mapId,
				t.frameId,
				t.mapRevision
			].every((e) => typeof e == "string" && L.test(e)) || !Number.isSafeInteger(t.generation) || t.generation < 0) throw new M("INVALID_ARGUMENT", "invalid map context");
			if (e.mapId !== void 0 && e.mapId !== t.mapId || e.mapRevision !== void 0 && e.mapRevision !== t.mapRevision) throw new M("INVALID_ARGUMENT", "mapId / mapRevision disagree with the context");
		}
		let n = t?.mapId ?? e.mapId, r = t?.mapRevision ?? e.mapRevision;
		if (!n || !r) throw new M("INVALID_ARGUMENT", "mapId and mapRevision (or a context) are required");
		if ((e.anchors || e.sync) && !t) throw new M("INVALID_ARGUMENT", "an anchor or sync transport needs a map context");
		this.context = t ? Object.freeze({ ...t }) : null, this.anchors = e.anchors ?? null, this.sync = e.sync ?? null;
		let i = e.freezeMs ?? 300;
		if (!(i >= 0) || !Number.isFinite(i)) throw new M("INVALID_ARGUMENT", "freezeMs must be a finite number ≥ 0");
		this.opts = {
			mapId: n,
			mapRevision: r,
			frameId: t?.frameId ?? n,
			worldTracking: e.worldTracking,
			freezeMs: i,
			source: e.source ?? "marker-core",
			sessionId: e.sessionId ?? `s-${ve()}`,
			schedule: e.schedule ?? ((e) => queueMicrotask(e))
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
		for (let t of _e) e[t] = {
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
		return !Number.isFinite(t) || t <= this.lastCaptureMs || e.fix.kind === "ok" && !I(e.fix.sessionFromRoom) ? !1 : (this.lastCaptureMs = t, this.opts.worldTracking ? this.stepStandard(e) : this.stepLight(e), !0);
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
		let n = ue, r = {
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
	localize(e = {}, t) {
		return this.stopped ? Promise.reject(new M("CANCELLED", "session stopped")) : e.spaceId !== void 0 && e.spaceId !== this.context?.spaceId ? Promise.reject(new M("INVALID_ARGUMENT", "space is not the one this session is bound to")) : e.mapId !== void 0 && e.mapId !== this.opts.mapId ? Promise.reject(new M("INVALID_ARGUMENT", "map is not the one this session tracks")) : t?.aborted ? Promise.reject(new M("CANCELLED", "aborted")) : new Promise((e, n) => {
			let r = {
				resolve: (n) => {
					t?.removeEventListener("abort", i), e(n);
				},
				reject: (e) => {
					t?.removeEventListener("abort", i), n(e);
				}
			}, i = () => {
				this.waiters.delete(r), r.reject(new M("CANCELLED", "aborted"));
			};
			t?.addEventListener("abort", i, { once: !0 }), this.waiters.add(r);
		});
	}
	async createAnchor(e, t) {
		let n = this.requireAnchors("createAnchor");
		if (!e || typeof e.idempotencyKey != "string" || !L.test(e.idempotencyKey) || !I({
			t: e.t,
			q: e.q
		})) throw new M("INVALID_ARGUMENT", "createAnchor: idempotencyKey and a rigid T_map_from_anchor are required");
		let r = await this.call((t) => n.create({
			idempotencyKey: e.idempotencyKey,
			t: [...e.t],
			q: [...e.q]
		}, t), t);
		return this.resolveAnchor(r.anchorId, t);
	}
	async resolveAnchor(e, t) {
		let n = this.requireAnchors("resolveAnchor");
		if (typeof e != "string" || !L.test(e)) throw new M("INVALID_ARGUMENT", "invalid anchor id");
		let r = await this.call((t) => n.resolve(e, t), t), i = this.context;
		if (r.mapRevision !== i.mapRevision || r.generation !== i.generation || r.pose.parent.kind !== "map" || r.pose.parent.id !== i.frameId) throw new M("REVISION_MISMATCH", "anchor does not belong to the session map context");
		if (r.id !== e || r.pose.child.kind !== "anchor" || !I(r.pose)) throw new M("INTERNAL", "malformed anchor record");
		return r;
	}
	async updateAnchor(e, t, n) {
		let r = this.requireAnchors("updateAnchor");
		if (!r.update) throw new M("UNSUPPORTED", "updateAnchor: the anchor transport has no update");
		if (typeof e != "string" || !L.test(e) || !t || !R(t.anchorVersion) || !I({
			t: t.t,
			q: t.q
		})) throw new M("INVALID_ARGUMENT", "updateAnchor: anchor id, anchorVersion and a rigid T_map_from_anchor are required");
		let i = r.update.bind(r), a = t.anchorVersion, o = [...t.t], s = [...t.q], c = await this.call((t) => i({
			anchorId: e,
			anchorVersion: a,
			t: o,
			q: s
		}, t), n);
		if (!c || c.anchorId !== e || c.deleted !== !1 || !pe(a, c.anchorVersion)) throw new M("INTERNAL", "malformed update receipt");
		return this.requestAnchorSync(), this.resolveAnchor(e, n);
	}
	async deleteAnchor(e, t, n) {
		let r = this.requireAnchors("deleteAnchor");
		if (!r.remove) throw new M("UNSUPPORTED", "deleteAnchor: the anchor transport has no remove");
		if (typeof e != "string" || !L.test(e) || !R(t)) throw new M("INVALID_ARGUMENT", "deleteAnchor: anchor id and anchorVersion are required");
		let i = r.remove.bind(r), a = await this.call((n) => i({
			anchorId: e,
			anchorVersion: t
		}, n), n);
		if (!a || a.anchorId !== e || a.deleted !== !0 || !pe(t, a.anchorVersion)) throw new M("INTERNAL", "malformed delete receipt");
		return this.requestAnchorSync(), {
			anchorId: e,
			anchorVersion: a.anchorVersion
		};
	}
	anchorSnapshot() {
		if (!this.sync) throw new M("UNSUPPORTED", "anchorSnapshot: no sync transport configured for this session");
		return this.checkSnapshot(this.sync.snapshot());
	}
	syncAnchors(e) {
		if (this.stopped) return Promise.reject(new M("CANCELLED", "session stopped"));
		let t = this.sync;
		if (!t) return Promise.reject(new M("UNSUPPORTED", "syncAnchors: no sync transport configured for this session"));
		if (!this.syncRun) {
			let n = this.call((e) => t.refresh(e), e).then((e) => this.checkSnapshot(e));
			this.syncRun = n;
			let r = () => {
				this.syncRun === n && (this.syncRun = null);
			};
			n.then(r, r);
		}
		return this.syncRun;
	}
	startAnchorSync(e, t = {}) {
		if (this.stopped) throw new M("CANCELLED", "session stopped");
		if (!this.sync) throw new M("UNSUPPORTED", "startAnchorSync: no sync transport configured for this session");
		if (this.syncLoop) throw new M("CONFLICT", "startAnchorSync: a sync loop is already running");
		if (typeof e != "function") throw new M("INVALID_ARGUMENT", "startAnchorSync: handler is required");
		let n = t.intervalMs ?? 3e3, r = t.jitter ?? .2, i = t.maxBackoffMs ?? 6e4;
		if (!Number.isInteger(n) || n < 1e3 || n > 6e4 || !(r >= 0 && r <= .5) || !Number.isInteger(i) || i < n || i > 6e5) throw new M("INVALID_ARGUMENT", "startAnchorSync: intervalMs 1000–60000, jitter 0–0.5, maxBackoffMs intervalMs–600000");
		let a = t.random ?? Math.random, o = t.setTimer ?? ((e, t) => setTimeout(e, t)), s = t.clearTimer ?? ((e) => clearTimeout(e)), c = !1, l = !1, u = !1, d = {
			handler: e,
			timer: void 0,
			delay: n,
			wake: () => {
				this.syncLoop === d && (c ? l = !0 : (d.timer !== void 0 && s(d.timer), d.timer = o(g, 0)));
			},
			stop: () => {
				u = !0, f();
			}
		}, f = () => {
			this.syncLoop === d && (this.syncLoop = null, d.timer !== void 0 && s(d.timer), d.timer = void 0);
		}, p = () => this.syncLoop === d && !this.stopped, m = (t) => {
			!u && !this.stopped && this.opts.schedule(() => !u && !this.stopped && e(t));
		}, h = (e) => {
			let t = e * r * (2 * a() - 1);
			d.timer = o(g, Math.max(0, Math.round(e + t)));
		}, g = () => {
			d.timer = void 0, p() && (c = !0, this.syncAnchors().then((e) => {
				c = !1, p() && (d.delay = n, m({
					kind: "snapshot",
					snapshot: e
				}), l ? (l = !1, h(0)) : h(n));
			}, (e) => {
				if (c = !1, l = !1, !p()) return;
				let t = e instanceof M ? e : new M("INTERNAL", "sync failed");
				if (t.code === "CANCELLED") return;
				let r = t.reason ? {
					code: t.code,
					retryable: t.retryable,
					reason: t.reason
				} : {
					code: t.code,
					retryable: t.retryable
				};
				t.retryable ? (m({
					kind: "error",
					error: r,
					final: !1
				}), d.delay = t.code === "RATE_LIMITED" ? Math.max(6e4, n) : Math.min(i, d.delay * 2), h(d.delay)) : (m({
					kind: "error",
					error: r,
					final: !0
				}), f());
			}));
		};
		return this.syncLoop = d, d.timer = o(g, 0), d.stop;
	}
	requestAnchorSync() {
		this.syncLoop?.wake();
	}
	checkSnapshot(e) {
		if (!e || !me.has(e.status) || !Array.isArray(e.anchors) || e.cursor !== null && typeof e.cursor != "string") throw new M("INTERNAL", "malformed sync snapshot");
		let t = e.status;
		if (t !== "ready") return Object.freeze({
			status: t,
			cursor: null,
			anchors: Object.freeze([])
		});
		let n = this.context;
		for (let t of e.anchors) {
			if (t.mapRevision !== n.mapRevision || t.generation !== n.generation || t.pose.parent.kind !== "map" || t.pose.parent.id !== n.frameId) throw new M("REVISION_MISMATCH", "synced anchor does not belong to the session map context");
			if (typeof t.id != "string" || !L.test(t.id) || t.pose.child.kind !== "anchor" || t.pose.child.id !== t.id || !I(t.pose)) throw new M("INTERNAL", "malformed synced anchor");
		}
		return Object.freeze({
			status: t,
			cursor: e.cursor,
			anchors: e.anchors
		});
	}
	requireAnchors(e) {
		if (this.stopped) throw new M("CANCELLED", "session stopped");
		if (!this.anchors) throw new M("UNSUPPORTED", `${e}: no anchor server configured for this session`);
		return this.anchors;
	}
	async call(e, t) {
		if (t?.aborted) throw new M("CANCELLED", "aborted");
		let n = new AbortController(), r = () => n.abort();
		t?.addEventListener("abort", r, { once: !0 }), this.inflight.add(n);
		try {
			let t = await e(n.signal);
			if (n.signal.aborted) throw new M("CANCELLED", this.stopped ? "session stopped" : "aborted");
			return t;
		} catch (e) {
			if (n.signal.aborted) throw new M("CANCELLED", this.stopped ? "session stopped" : "aborted");
			if (e instanceof M) throw e;
			let t = e?.code;
			if (typeof t == "string" && he.has(t)) {
				let n = e.reason;
				throw new M(t, `anchor transport: ${t}`, e.retryable === !0, t === "CONFLICT" && (n === "STALE_VERSION" || n === "IDEMPOTENCY_CONFLICT") ? n : void 0);
			}
			throw t === "BUSY" ? new M("CONFLICT", "sync transport busy", !0) : t === "CAPACITY" ? new M("INTERNAL", "sync transport: map exceeds the client capacity") : new M("INTERNAL", "anchor transport failed");
		} finally {
			t?.removeEventListener("abort", r), this.inflight.delete(n);
		}
	}
	nearbyAnchors(e, t) {
		return this.unsupported("nearbyAnchors");
	}
	checkScene(e) {
		return this.unsupported("checkScene");
	}
	unsupported(e) {
		return Promise.reject(new M(this.stopped ? "CANCELLED" : "UNSUPPORTED", `${e}: not implemented by the server yet (sdk-server-v1)`));
	}
	stop() {
		if (!this.stopped) {
			this.stopped = !0, this.state = "stopped", this.pending = null;
			let e = [...this.stateHandlers];
			this.poseHandlers.clear(), this.stateHandlers.clear();
			for (let t of e) t("stopped");
			for (let e of [...this.waiters]) e.reject(new M("CANCELLED", "session stopped"));
			this.waiters.clear();
			for (let e of [...this.inflight]) e.abort();
			this.inflight.clear(), this.syncLoop?.stop(), this.sync?.close();
		}
		return Promise.resolve();
	}
}, be = {
	tracking: "tracking",
	limited: "limited",
	initializing: "limited",
	lost: "lost"
};
function xe(e, t = {}) {
	let n = t.roomInVo ?? te;
	if (!I(n)) throw RangeError("roomInVo is not rigid");
	let r = be[e.state], i = e.pose === null || e.state !== "tracking" && e.state !== "limited" ? { kind: "none" } : e.consistency === "conflict" ? { kind: "conflict" } : {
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
		fix: i
	};
}
function Se(e) {
	return e.pose && I(e.pose) ? {
		t: [...e.pose.t],
		q: [...e.pose.q]
	} : null;
}
// src/render-pose.ts
var Ce = (e) => [
	-e[0],
	-e[1],
	-e[2],
	e[3]
];
function z(e) {
	let t = Math.hypot(e[0], e[1], e[2], e[3]) || 1, n = e[3] < 0 ? -1 / t : 1 / t;
	return [
		e[0] * n,
		e[1] * n,
		e[2] * n,
		e[3] * n
	];
}
function B(e) {
	let t = z(e), n = Math.hypot(t[0], t[1], t[2]);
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
function V(e) {
	let t = Math.hypot(e[0], e[1], e[2]);
	if (t < 1e-12) return z([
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
function we(e, t, n) {
	let r = B(P(Ce(e), t));
	return z(P(e, V([
		r[0] * n,
		r[1] * n,
		r[2] * n
	])));
}
var H = (e, t) => [
	e[0] * t,
	e[1] * t,
	e[2] * t
], U = (e, t) => [
	e[0] + t[0],
	e[1] + t[1],
	e[2] + t[2]
], Te = (e, t) => [
	e[0] - t[0],
	e[1] - t[1],
	e[2] - t[2]
], Ee = (e) => Math.hypot(e[0], e[1], e[2]), De = class {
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
	push(e, t, n = e) {
		if (!t) {
			this.reset();
			return;
		}
		if (this.last && e <= this.last.tMs) return;
		let r = {
			tMs: e,
			pose: {
				t: [...t.t],
				q: z(t.q)
			}
		}, i = this.o.mode === "predict" && this.shown ? this.poseAt(n) : null, a = this.last;
		if (a && e - a.tMs <= this.o.gapMs) {
			let t = e - a.tMs, n = this.o.velocityAlpha, i = H(Te(r.pose.t, a.pose.t), 1 / t), o = H(B(P(r.pose.q, Ce(a.pose.q))), 1 / t);
			this.v = U(H(i, n), H(this.v, 1 - n)), this.w = U(H(o, n), H(this.w, 1 - n));
		} else this.v = [
			0,
			0,
			0
		], this.w = [
			0,
			0,
			0
		];
		if (this.prev = a, this.last = r, this.offT = [
			0,
			0,
			0
		], this.offR = [
			0,
			0,
			0
		], i) {
			let e = this.base(n), t = Te(i.t, e.t), r = B(P(i.q, Ce(e.q))), a = Ee(r) * 180 / Math.PI;
			Ee(t) <= this.o.snapM && a <= this.o.snapDeg && (this.offT = t, this.offR = r, this.offAtMs = n);
		}
	}
	pushGyro(e, t) {
		if (!Number.isFinite(e) || !t.every(Number.isFinite)) return;
		let n = this.gyro;
		if (!(n.length && e <= n[n.length - 1].tMs)) for (n.push({
			tMs: e,
			w: H(t, .001)
		}); n.length > 2 && n[0].tMs < e - 1e3;) n.shift();
	}
	gyroDelta(e, t, n) {
		let r = this.gyro;
		if (!r.length || n - r[r.length - 1].tMs > this.o.gyroMaxAgeMs || r[0].tMs > e) return null;
		let i = [
			0,
			0,
			0,
			1
		];
		for (let n = 0; n < r.length; n++) {
			let a = Math.max(e, r[n].tMs), o = Math.min(t, n + 1 < r.length ? r[n + 1].tMs : 1e400);
			o > a && (i = P(i, V(H(r[n].w, o - a))));
		}
		return B(i);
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
		let n = Math.exp(-Math.max(0, e - this.offAtMs) / this.o.correctionMs);
		return n < .001 ? t : {
			t: U(t.t, H(this.offT, n)),
			q: z(P(V(H(this.offR, n)), t.q))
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
				t: U(n.pose.t, H(Te(t.pose.t, n.pose.t), i)),
				q: we(n.pose.q, t.pose.q, i)
			};
		}
		let n = Math.min(this.o.maxHorizonMs, Math.max(0, e - t.tMs)), r = U(t.pose.t, H(this.v, n)), i = n > 0 ? this.gyroDelta(t.tMs, t.tMs + n, e) : null;
		return i ? {
			t: r,
			q: z(P(t.pose.q, V(i)))
		} : {
			t: r,
			q: z(P(V(H(this.w, n)), t.pose.q))
		};
	}
}, W = class extends Error {
	code;
	retryable;
	constructor(e, t, n) {
		super(n ?? "studio: " + e), this.code = e, this.retryable = t;
	}
}, Oe = 8192, ke = 0xa00000, Ae = 2 ** 53 - 1, je = /^[A-Za-z0-9_-]{1,80}$/, Me = (e) => typeof e == "string" && je.test(e), Ne = {
	android: [
		"arcore",
		"native-vo",
		"marker"
	],
	ios: [
		"arkit",
		"native-vo",
		"marker"
	],
	web: [
		"webxr",
		"wasm-vo",
		"marker"
	],
	"unity-android": [
		"arcore",
		"native-vo",
		"marker"
	],
	"unity-ios": [
		"arkit",
		"native-vo",
		"marker"
	]
}, G = (e) => {
	throw new W("invalid", !1, "studio capture: " + e);
}, Pe = (e) => Array.from(e, (e) => e.toString(16).padStart(2, "0")).join("");
function Fe() {
	let e = /* @__PURE__ */ new Uint8Array(16);
	return crypto.getRandomValues(e), "cap-" + Pe(e);
}
async function Ie(e) {
	return Pe(new Uint8Array(await crypto.subtle.digest("SHA-256", e)));
}
function Le(e, t) {
	let n;
	try {
		n = JSON.parse(new TextDecoder("utf-8", { fatal: !0 }).decode(e));
	} catch {
		return G("map is not UTF-8 JSON");
	}
	if (typeof n != "object" || !n || Array.isArray(n)) return G("map");
	let r = n;
	r.schema !== 1 && G("map schema"), r.producer !== "device" && G("map producer must be device");
	for (let e of [
		"spaceId",
		"mapId",
		"frameId",
		"baseRevision"
	]) e in r && r[e] === t[e] || G("map " + e + " differs from the task");
	let i = r.landmarks;
	return (!Array.isArray(i) || i.length < 1 || i.length > 1e4) && G("map landmarks"), i.length;
}
var Re = (e, t, n) => Number.isSafeInteger(e) && e >= t && e <= n, ze = (e) => e === null ? "null" : JSON.stringify(e);
async function Be(e, t) {
	(!(t instanceof Uint8Array) || t.length < 1 || t.length > 0xa00000) && G("map size");
	let n = Le(t, e);
	for (let t of [
		"captureId",
		"taskId",
		"spaceId",
		"mapId",
		"frameId",
		"buildId"
	]) Me(e[t]) || G(t);
	e.baseRevision !== null && !Me(e.baseRevision) && G("baseRevision"), Re(e.generation, 0, Ae) || G("generation");
	let r = Ne[e.platform];
	r || G("platform"), r.includes(e.provider) || G("provider/platform"), Re(e.durationMs, 1, 864e5) || G("durationMs"), Re(e.frames, 1, 1e7) || G("frames"), Re(e.trackingFrames, 0, e.frames) || G("trackingFrames"), e.coverage !== null && !(e.coverage >= 0 && e.coverage <= 1) && G("coverage"), e.positionSigmaM !== null && !(e.positionSigmaM >= 0 && e.positionSigmaM <= 1e3) && G("positionSigmaM"), e.calibrated !== !0 && e.calibrated !== !1 && G("calibrated"), e.calibrated && e.positionSigmaM === null && G("calibrated");
	let i = "{\"schema\":1,\"captureId\":\"" + e.captureId + "\",\"taskId\":\"" + e.taskId + "\",\"spaceId\":\"" + e.spaceId + "\",\"mapId\":\"" + e.mapId + "\",\"frameId\":\"" + e.frameId + "\",\"baseRevision\":" + (e.baseRevision === null ? "null" : "\"" + e.baseRevision + "\"") + ",\"generation\":" + e.generation + ",\"mapSha256\":\"" + await Ie(t) + "\",\"platform\":\"" + e.platform + "\",\"provider\":\"" + e.provider + "\",\"buildId\":\"" + e.buildId + "\",\"durationMs\":" + e.durationMs + ",\"quality\":{\"frames\":" + e.frames + ",\"trackingFrames\":" + e.trackingFrames + ",\"landmarks\":" + n + ",\"coverage\":" + ze(e.coverage) + ",\"positionSigmaM\":" + ze(e.positionSigmaM) + ",\"calibrated\":" + e.calibrated + "}}", a = new TextEncoder().encode(i);
	return a.length > 8192 && G("manifest size"), a;
}
function Ve(e, t) {
	(e.length < 1 || e.length > 8192) && G("manifest size"), (t.length < 1 || t.length > 0xa00000) && G("map size");
	let n = new Uint8Array(4 + e.length + t.length);
	return new DataView(n.buffer).setUint32(0, e.length, !1), n.set(e, 4), n.set(t, 4 + e.length), n;
}
function He(e) {
	return e === 401 ? new W("unauthorized", !0) : e === 403 ? new W("forbidden", !0) : e === 404 ? new W("not-found", !0) : e === 409 ? new W("conflict", !1) : e === 429 ? new W("rate-limited", !0) : e >= 500 || e >= 300 && e < 400 ? new W("network", !0) : new W("invalid", !1);
}
async function Ue(e, t, n, r, i) {
	let a;
	try {
		a = new URL(e.baseUrl);
	} catch {
		return G("baseUrl");
	}
	let o = [
		"localhost",
		"127.0.0.1",
		"[::1]"
	].includes(a.hostname);
	(a.username || a.password || a.search || a.hash || a.pathname !== "/" || !(a.protocol === "https:" || a.protocol === "http:" && o)) && G("baseUrl"), (![
		t,
		n,
		r
	].every(Me) || i.length < 6 || i.length > 0xa02004) && G("request");
	let s = e.fetch ?? fetch, c = new AbortController(), l = setTimeout(() => c.abort(), e.timeoutMs ?? 6e4);
	try {
		let o;
		try {
			o = await e.getToken();
		} catch {
			throw new W("network", !0);
		}
		if (typeof o != "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(o)) throw new W("unauthorized", !0);
		let l;
		try {
			l = await s(a.origin + "/v1/spaces/" + t + "/maps/" + n + "/studio/tasks/" + r + "/capture", {
				method: "POST",
				body: i,
				redirect: "manual",
				credentials: "omit",
				cache: "no-store",
				signal: c.signal,
				headers: {
					authorization: "Bearer " + o,
					accept: "application/json",
					"content-type": "application/octet-stream"
				}
			});
		} catch {
			throw new W("network", !0);
		}
		if (l.status < 200 || l.status > 299) throw He(l.status === 0 ? 302 : l.status);
		let u;
		try {
			let e = await l.text();
			if (e.length > 4096) throw Error("too long");
			u = JSON.parse(e);
		} catch {
			throw new W("bad-response", !0);
		}
		let d = u;
		if (!d || typeof d != "object" || !Me(d.candidateId) || typeof d.replayed != "boolean") throw new W("bad-response", !0);
		return {
			candidateId: d.candidateId,
			replayed: d.replayed
		};
	} finally {
		clearTimeout(l);
	}
}
var We = class {
	items = /* @__PURE__ */ new Map();
	async list() {
		return [...this.items.values()].map((e) => ({ ...e }));
	}
	async get(e) {
		let t = this.items.get(e);
		return t && { ...t };
	}
	async put(e) {
		this.items.set(e.captureId, { ...e });
	}
	async delete(e) {
		this.items.delete(e);
	}
}, Ge = class {
	store;
	constructor(e) {
		this.store = e;
	}
	async add(e, t) {
		let n = await Be(e, t);
		if (await this.store.get(e.captureId)) throw new W("conflict", !1, "studio outbox: capture id already queued");
		let r = {
			captureId: e.captureId,
			taskId: e.taskId,
			spaceId: e.spaceId,
			mapId: e.mapId,
			state: "pending",
			attempts: 0,
			candidateId: null,
			replayed: !1,
			lastError: null,
			manifest: n,
			map: t.slice()
		};
		return await this.store.put(r), r;
	}
	items() {
		return this.store.list();
	}
	async submit(e, t) {
		let n = await this.store.get(e);
		if (!n) throw new W("not-found", !1, "studio outbox: no such capture");
		if (n.state !== "pending") return n;
		if (JSON.parse(new TextDecoder().decode(n.manifest)).mapSha256 !== await Ie(n.map)) return n.state = "rejected", n.lastError = "local-copy-damaged", await this.store.put(n), n;
		n.attempts++, await this.store.put(n);
		try {
			let e = await t(n.spaceId, n.mapId, n.taskId, Ve(n.manifest, n.map));
			n.state = "submitted", n.candidateId = e.candidateId, n.replayed = e.replayed, n.lastError = null;
		} catch (e) {
			let t = e instanceof W ? e : new W("network", !0);
			n.lastError = t.code, t.retryable || (n.state = "rejected");
		}
		return await this.store.put(n), n;
	}
	async submitPending(e) {
		let t = 0;
		for (let n of await this.store.list()) n.state === "pending" && (await this.submit(n.captureId, e)).state === "submitted" && t++;
		return t;
	}
	remove(e) {
		return this.store.delete(e);
	}
};
// ../../prototypes/visual-tracking/src/imu.ts
function Ke(e = 0) {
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
async function qe(e) {
	try {
		return (await navigator.permissions.query({ name: e })).state !== "denied";
	} catch {
		return !0;
	}
}
function Je(e, t, n) {
	let r = globalThis.Gyroscope, i = globalThis.Accelerometer;
	return !r || !i ? (n.push("Generic Sensor API недоступен"), Promise.resolve(null)) : Promise.all([qe("gyroscope"), qe("accelerometer")]).then(([a, o]) => !a || !o ? (n.push("нет разрешения на гироскоп/акселерометр"), null) : new Promise((a) => {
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
async function Ye(e, t, n) {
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
async function Xe(e, t = 60) {
	let n = [];
	return await Je(t, e, n) || await Ye(e, n, t) || {
		info: {
			api: "none",
			requestedHz: t,
			notes: n
		},
		stop: () => {}
	};
}
// ../../prototypes/visual-tracking/src/frame-loop.ts
function Ze(e, t) {
	if (!e.length) return NaN;
	let n = [...e].sort((e, t) => e - t);
	return n[Math.min(n.length - 1, Math.max(0, Math.ceil(t / 100 * n.length) - 1))];
}
var Qe = class {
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
			workerMsP50: Ze(this.ms, 50),
			workerMsP95: Ze(this.ms, 95),
			fps: this.fps
		};
	}
}, $e = class {
	timeoutMs;
	report;
	waiting = /* @__PURE__ */ new Map();
	constructor(e, t) {
		this.timeoutMs = e, this.report = t;
	}
	request(e, t) {
		return new Promise((n) => {
			let r = setTimeout(() => this.complete(e, null, "worker request timed out"), this.timeoutMs);
			this.waiting.set(e, {
				resolve: n,
				timer: r
			});
			try {
				t();
			} catch {
				this.complete(e, null, "worker request could not be sent");
			}
		});
	}
	complete(e, t, n) {
		let r = this.waiting.get(e);
		r && (this.waiting.delete(e), clearTimeout(r.timer), r.resolve(n ? null : t), n && this.report(n));
	}
	cancelAll() {
		for (let e of this.waiting.keys()) this.complete(e, null);
	}
}, et = 1e4;
function tt(e, t, n, r) {
	let i = r ?? [
		0,
		0,
		0
	], a = l(t, [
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
async function nt(e) {
	let { id: t, sizeM: n } = e.marker;
	if (!(Number.isInteger(t) && t >= 0 && t < 250)) throw RangeError("marker id must be 0..249");
	if (!(n > .02 && n < 2)) throw RangeError("marker size must be 0.02..2 m");
	if (!e.stream && !navigator.mediaDevices?.getUserMedia) throw Error("camera API unavailable (https or localhost needed)");
	let r = [], i = /* @__PURE__ */ new Set(), a = Ke(screen.orientation?.angle ?? 0), o = null, s = null, c = e.imu === !1 ? null : await Xe((e) => {
		if (r.push(e), r.length > 600 && r.shift(), o === null || !i.size) return;
		let t = tt(e, a, o, s);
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
	let d = e.video, f = null, p = () => {
		try {
			f?.terminate();
		} catch {}
		f = null;
		try {
			c?.stop();
		} catch {}
		if (l) {
			for (let e of u.getTracks()) try {
				e.stop();
			} catch {}
			try {
				d.srcObject === u && (d.srcObject = null);
			} catch {}
		}
	};
	try {
		d.srcObject !== u && (d.srcObject = u), d.muted = !0, d.playsInline = !0, await d.play(), d.videoWidth || await new Promise((e) => d.addEventListener("loadedmetadata", () => e(), { once: !0 }));
		let a = Math.round(e.width ?? 480), l = Math.round(a * d.videoHeight / d.videoWidth / 2) * 2, m = u.getVideoTracks()[0]?.getSettings(), h = e.createWorker ? e.createWorker() : new Worker(new URL(
			/* @vite-ignore */
			new URL("assets/worker-BvfxyQYo.js", import.meta.url).href,
			"" + import.meta.url
		), {
			type: "module",
			name: "ar-map-vo"
		});
		f = h;
		let g = /* @__PURE__ */ new Set(), _ = /* @__PURE__ */ new Set(), v = (typeof OffscreenCanvas < "u" ? new OffscreenCanvas(a, l) : Object.assign(document.createElement("canvas"), {
			width: a,
			height: l
		})).getContext("2d", { willReadFrequently: !0 });
		if (!v) throw Error("camera capture canvas unavailable");
		let y = null, b = (e, t = [..._]) => {
			for (let n of t) try {
				n(e);
			} catch {}
		}, x = new $e(et, b), S = new $e(et, b), C = 0, w = 0, T = (e, t = []) => h.postMessage(e, t), E = !e.createWorker, D = typeof createImageBitmap != "function" || typeof OffscreenCanvas > "u", O, k = (e, t, n) => {
			T({
				type: "frame",
				seq: ++w,
				tMs: e,
				width: a,
				height: l,
				buffer: t,
				imu: r,
				...n ? { bitmap: n } : {}
			}, n ? [t, n] : [t]), r = [], y = null;
		}, A = new Qe((e) => {
			if (E && !D) {
				let t = () => {
					O === n && (clearTimeout(n), O = void 0, D = !0, A.done(null), b("bitmap capture failed, switching to canvas"));
				}, n = setTimeout(t, 1e3);
				O = n;
				try {
					createImageBitmap(d, {
						resizeWidth: a,
						resizeHeight: l,
						resizeQuality: "low"
					}).then((r) => {
						if (O !== n) r.close();
						else try {
							k(e, y ?? /* @__PURE__ */ new ArrayBuffer(0), r), clearTimeout(n), O = void 0;
						} catch {
							r.close(), t();
						}
					}, t);
				} catch {
					t();
				}
			} else v.drawImage(d, 0, 0, a, l), k(e, v.getImageData(0, 0, a, l).data.buffer);
		}), j = () => {
			O !== void 0 && (clearTimeout(O), O = void 0, A.done(null));
		}, M = !0, N = null, P = () => {
			if (M) {
				M = !1, j();
				try {
					N?.();
				} catch {}
				N = null, g.clear(), i.clear(), x.cancelAll(), S.cancelAll(), _.clear(), h.onmessage = null, h.onerror = null, h.onmessageerror = null, p();
			}
		}, F = (e) => {
			if (!M) return;
			let t = [..._];
			P(), b(e, t);
		};
		h.onmessage = (e) => {
			if (!M) return;
			let t = e.data;
			if (t.type === "snapshot") return;
			if (t.type === "coverage") {
				S.complete(t.id, {
					coverage: t.coverage,
					hint: t.hint
				}, t.error);
				return;
			}
			if (t.type === "geometry") {
				x.complete(t.id, t.geometry, t.error);
				return;
			}
			if (t.type === "draft") return;
			if (t.buffer && (y = t.buffer), t.type === "error") {
				t.message.startsWith("bitmap read failed") && (D = !0), A.done(null), b(t.message);
				return;
			}
			t.bitmapSupported && (E = !0), A.done(t.workerMs), o = t.out.imu?.offsetMs ?? o, s = t.out.imu?.gyroBias ?? s;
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
			F(e.message || "worker error");
		}, h.onmessageerror = () => {
			F("worker message could not be decoded");
		}, T({
			type: "start",
			cfg: {
				markerId: t,
				markerSizeM: n,
				imu: !!c && c.info.api !== "none",
				screenAngleDeg: screen.orientation?.angle ?? 0,
				outdoor: !!e.outdoor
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
		let I = () => {
			if (!M) return;
			let e = d;
			if (e.requestVideoFrameCallback) {
				let t = e.requestVideoFrameCallback((e, t) => ee(t?.captureTime ?? e));
				N = () => e.cancelVideoFrameCallback?.(t);
			} else {
				let e = requestAnimationFrame(() => ee(performance.now()));
				N = () => cancelAnimationFrame(e);
			}
		}, ee = (e) => {
			if (N = null, !M) return;
			let t = performance.now();
			try {
				A.offer(e > 0 && e <= t + 1 ? e : t), I();
			} catch {
				F("camera frame could not be sent");
			}
		};
		return I(), {
			info: {
				width: a,
				height: l,
				camera: {
					width: d.videoWidth,
					height: d.videoHeight,
					fps: m?.frameRate ?? null
				},
				imu: c?.info.api ?? "none"
			},
			onFrame(e) {
				return M && g.add(e), () => g.delete(e);
			},
			roomGeometry(e) {
				if (!M) return Promise.resolve(null);
				let t = ++C;
				return x.request(t, () => T({
					type: "geometry",
					id: t,
					...e && "floorY" in e ? { floorY: e.floorY } : {}
				}));
			},
			scanCoverage() {
				if (!M) return Promise.resolve(null);
				let e = ++C;
				return S.request(e, () => T({
					type: "coverage",
					id: e
				}));
			},
			onGyro(e) {
				return M && i.add(e), () => i.delete(e);
			},
			onError(e) {
				return M && _.add(e), () => _.delete(e);
			},
			stats: () => A.stats(),
			reset: () => {
				if (M) {
					j(), r = [], x.cancelAll(), S.cancelAll();
					try {
						T({ type: "reset" });
					} catch {
						F("tracking reset could not be sent");
					}
				}
			},
			stop: P
		};
	} catch (e) {
		throw p(), e;
	}
}
// ../../prototypes/visual-tracking/src/room-geometry.ts
var rt = 1, it = 2, at = 3;
function ot(e) {
	let t = e >>> 0;
	return () => {
		t = t + 0x6d2b79f5 >>> 0;
		let e = t;
		return e = Math.imul(e ^ e >>> 15, e | 1), e ^= e + Math.imul(e ^ e >>> 7, e | 61), ((e ^ e >>> 14) >>> 0) / 4294967296;
	};
}
var K = (e, t) => {
	if (!e.length) return NaN;
	let n = [...e].sort((e, t) => e - t);
	return n[Math.min(n.length - 1, Math.max(0, Math.round(t * (n.length - 1))))];
};
function st(e, t) {
	if (!e.length) return [];
	let n = .02, r = Math.min(...e), i = Math.floor((Math.max(...e) - r) / n) + 1, a = new Float64Array(i);
	for (let t of e) a[Math.floor((t - r) / n)] += 1;
	let o = new Float64Array(i);
	for (let e = 0; e < i; e++) o[e] = (a[e - 1] ?? 0) + a[e] + (a[e + 1] ?? 0);
	let s = [];
	for (let e = 0; e < i; e++) o[e] < t || o[e] < (o[e - 1] ?? 0) || o[e] < (o[e + 1] ?? 0) || s.length && e - Math.round((s[s.length - 1].y - r) / n) < 3 || s.push({
		y: r + (e + .5) * n,
		count: o[e]
	});
	return s;
}
function ct(e, t, n) {
	let r = .5, i = e.filter((e) => e[1] > t - .2 && e[1] < t + .35), a = /* @__PURE__ */ new Map();
	return (e, o) => {
		let s = Math.floor(e / r), c = Math.floor(o / r), l = `${s},${c}`, u = a.get(l);
		if (u !== void 0) return u;
		let d = (s + .5) * r, f = (c + .5) * r, p = i.filter((e) => Math.hypot(e[0] - d, e[2] - f) < .75).map((e) => e[1]), m = t;
		if (p.length >= 3) {
			let e = t - .2, r = /* @__PURE__ */ new Uint16Array(28);
			for (let t of p) r[Math.min(27, Math.max(0, Math.floor((t - e) / .02)))] += 1;
			for (let t = 0; t < 28; t++) if ((r[t - 1] ?? 0) + r[t] + (r[t + 1] ?? 0) >= 3) {
				let r = p.filter((r) => Math.abs(r - (e + (t + .5) * .02)) < Math.max(n, .03));
				m = r.length ? K(r, .5) : e + (t + .5) * .02;
				break;
			}
		}
		return a.set(l, m), m;
	};
}
function lt(e, t, n) {
	let r = e.filter((e) => Math.abs(e - t) < n);
	return r.length ? {
		y: K(r, .5),
		points: r.length
	} : null;
}
function ut(e, t = {}) {
	let n = {
		floorY: t.floorY ?? null,
		minSeen: t.minSeen ?? 3,
		cellM: t.cellM ?? .1,
		planeTolM: t.planeTolM ?? .03,
		wallMinSpanM: t.wallMinSpanM ?? .6,
		wallMinPoints: t.wallMinPoints ?? 15,
		wallMaxGapM: t.wallMaxGapM ?? .8,
		wallMinTopM: t.wallMinTopM ?? 1,
		obstacleMinH: t.obstacleMinH ?? .2,
		obstacleMaxH: t.obstacleMaxH ?? 1.9,
		obstacleCellPoints: t.obstacleCellPoints ?? 1,
		obstacleLinkM: t.obstacleLinkM ?? .25,
		obstacleMinPoints: t.obstacleMinPoints ?? 8,
		floorReachM: t.floorReachM ?? .3,
		wallBandM: t.wallBandM ?? .12,
		obstacleMinTopM: t.obstacleMinTopM ?? .25,
		seed: t.seed ?? 1
	}, r = e.filter((e) => (e.seen ?? n.minSeen) >= n.minSeen && e.X.every(Number.isFinite)).map((e) => e.X), i = {
		version: "room-geometry-v0",
		points: {
			used: r.length,
			total: e.length
		},
		floor: null,
		ceiling: null,
		walls: [],
		obstacles: [],
		grid: null
	};
	if (r.length < 10) return i;
	let a = r.map((e) => e[1]), o = st(a, Math.max(12, .04 * r.length)), s = n.floorY ?? o[0]?.y ?? null;
	i.floor = s === null ? null : lt(a, s, n.floorY === null ? n.planeTolM : .06), i.floor && i.floor.points < 5 && (i.floor = null);
	let c = i.floor?.y ?? K(a, .02), l = o.filter((e) => e.y > c + 1.8).pop();
	i.ceiling = l ? lt(a, l.y, n.planeTolM) : null;
	let u = i.ceiling?.y ?? 1e400, d = ct(r, c, n.planeTolM), f = (e, t) => d(e, t), p = (e) => Math.abs(e[1] - f(e[0], e[2])) < n.planeTolM * 1.5, m = (e) => Math.abs(e[1] - u) < n.planeTolM * 1.5, h = ot(n.seed), g = r.filter((e) => !p(e) && !m(e));
	for (let e = 0; e < 12 && g.length >= n.wallMinPoints; e++) {
		let e = null, t = g.length, r = new Float64Array(t), a = new Float64Array(t);
		for (let e = 0; e < t; e++) r[e] = g[e][0], a[e] = g[e][2];
		let o = n.planeTolM;
		for (let n = 0; n < 300; n++) {
			let n = Math.floor(h() * t), i = Math.floor(h() * t), s = r[i] - r[n], c = a[i] - a[n], l = Math.hypot(s, c);
			if (l < .2) continue;
			let u = -c / l, d = s / l, f = u * r[n] + d * a[n], p = 0;
			for (let e = 0; e < t; e++) Math.abs(u * r[e] + d * a[e] - f) < o && p++;
			(!e || p > e.count) && (e = {
				n: [u, d],
				d: f,
				count: p
			});
		}
		let s = e ? g.filter((t) => Math.abs(e.n[0] * t[0] + e.n[1] * t[2] - e.d) < n.planeTolM) : [];
		if (!e || s.length < n.wallMinPoints) break;
		let l = s, u = l.reduce((e, t) => e + t[0], 0) / l.length, d = l.reduce((e, t) => e + t[2], 0) / l.length, f = 0, p = 0, m = 0;
		for (let e of l) f += (e[0] - u) ** 2, p += (e[0] - u) * (e[2] - d), m += (e[2] - d) ** 2;
		let _ = .5 * Math.atan2(2 * p, f - m), v = [Math.cos(_), Math.sin(_)], y = [-v[1], v[0]], b = y[0] * u + y[1] * d;
		b > 0 && (y = [-y[0], -y[1]], b = -b);
		let x = l.map((e) => ({
			p: e,
			s: v[0] * (e[0] - u) + v[1] * (e[2] - d)
		})).sort((e, t) => e.s - t.s), S = {
			from: 0,
			to: 0
		};
		for (let e = 1, t = 0; e <= x.length; e++) (e === x.length || x[e].s - x[e - 1].s > n.wallMaxGapM) && (e - t > S.to - S.from && (S = {
			from: t,
			to: e
		}), t = e);
		let C = x.slice(S.from, S.to).map((e) => e.p), w = new Set(C.length >= n.wallMinPoints ? C : l);
		if (g = g.filter((e) => !w.has(e)), C.length < n.wallMinPoints) continue;
		let T = x.slice(S.from, S.to).map((e) => e.s), E = K(T, .02), D = K(T, .98), O = C.map((e) => e[1]), k = K(O, .98);
		if (D - E < n.wallMinSpanM || k - c < n.wallMinTopM) continue;
		let A = Math.sqrt(C.reduce((e, t) => e + (y[0] * t[0] + y[1] * t[2] - b) ** 2, 0) / C.length);
		i.walls.push({
			normal: y,
			d: b,
			from: [u + v[0] * E, d + v[1] * E],
			to: [u + v[0] * D, d + v[1] * D],
			yMin: K(O, .02),
			yMax: k,
			points: C.length,
			rmsM: A
		});
	}
	i.walls.sort((e, t) => t.points - e.points);
	for (let e = 0; e < i.walls.length; e++) for (let t = i.walls.length - 1; t > e; t--) {
		let n = i.walls[e], r = i.walls[t];
		if (n.normal[0] * r.normal[0] + n.normal[1] * r.normal[1] < Math.cos(10 * Math.PI / 180) || Math.abs(n.d - r.d) > .15) continue;
		let a = [n.normal[1], -n.normal[0]], o = (e) => a[0] * e[0] + a[1] * e[1], s = [
			n.from,
			n.to,
			r.from,
			r.to
		].sort((e, t) => o(e) - o(t)), c = (e) => {
			let t = n.normal[0] * e[0] + n.normal[1] * e[1] - n.d;
			return [e[0] - n.normal[0] * t, e[1] - n.normal[1] * t];
		};
		n.from = c(s[0]), n.to = c(s[3]), n.yMin = Math.min(n.yMin, r.yMin), n.yMax = Math.max(n.yMax, r.yMax), n.points += r.points, i.walls.splice(t, 1);
	}
	let _ = (e, t, n) => i.walls.some((r) => r.normal[0] * e + r.normal[1] * t - r.d < -n), v = (e) => i.walls.some((t) => t.normal[0] * e[0] + t.normal[1] * e[2] - t.d < n.wallBandM), y = r.map((e) => e[0]), b = r.map((e) => e[2]), x = n.cellM, S = Math.floor(K(y, 0) / x) * x, C = Math.floor(K(b, 0) / x) * x, w = Math.min(400, Math.ceil((Math.max(...y) - S) / x) + 1), T = Math.min(400, Math.ceil((Math.max(...b) - C) / x) + 1), E = (e, t) => {
		let n = Math.floor((e - S) / x), r = Math.floor((t - C) / x);
		return n >= 0 && r >= 0 && n < w && r < T ? r * w + n : -1;
	}, D = new Uint8Array(w * T), O = new Uint16Array(w * T), k = new Float32Array(w * T).fill(-1e400), A = Array.from({ length: w * T }, () => []);
	for (let e of r) {
		let t = E(e[0], e[2]);
		if (t < 0) continue;
		let r = e[1] - f(e[0], e[2]);
		p(e) ? D[t] = 1 : r > n.obstacleMinH && r < n.obstacleMaxH && !v(e) && !_(e[0], e[2], n.planeTolM) && (O[t] += 1, k[t] = Math.max(k[t], e[1]), A[t].push(e));
	}
	let j = (e) => O[e] >= n.obstacleCellPoints, M = Math.max(1, Math.round(n.obstacleLinkM / x)), N = new Int32Array(w * T).fill(-1);
	for (let e = 0; e < w * T; e++) {
		if (!j(e) || N[e] >= 0) continue;
		let t = [], r = [e];
		for (N[e] = e; r.length;) {
			let n = r.pop();
			t.push(n);
			let i = n % w, a = (n - i) / w;
			for (let t = -M; t <= M; t++) for (let n = -M; n <= M; n++) {
				let o = i + n, s = a + t;
				if (o < 0 || s < 0 || o >= w || s >= T || n * n + t * t > M * M) continue;
				let c = s * w + o;
				N[c] < 0 && j(c) && (N[c] = e, r.push(c));
			}
		}
		let a = t.flatMap((e) => A[e]), o = a.map((e) => e[1] - f(e[0], e[2]));
		if (a.length < n.obstacleMinPoints || K(o, .95) < n.obstacleMinTopM) {
			for (let e of t) O[e] = 0;
			continue;
		}
		let s = Math.min(...a.map((e) => e[0])), c = Math.max(...a.map((e) => e[0])), l = Math.min(...a.map((e) => e[2])), u = Math.max(...a.map((e) => e[2])), d = f((s + c) / 2, (l + u) / 2);
		i.obstacles.push({
			min: [
				s,
				d,
				l
			],
			max: [
				c,
				d + K(o, .95),
				u
			],
			points: a.length
		});
	}
	{
		let e = Math.round(n.floorReachM / x), t = D.slice();
		for (let n = 0; n < T; n++) for (let r = 0; r < w; r++) if (t[n * w + r]) for (let t = -e; t <= e; t++) for (let i = -e; i <= e; i++) {
			let a = r + i, o = n + t;
			a >= 0 && o >= 0 && a < w && o < T && i * i + t * t <= e * e && (D[o * w + a] = 1);
		}
	}
	let P = new Uint8Array(w * T);
	for (let e = 0; e < T; e++) for (let t = 0; t < w; t++) {
		let n = e * w + t, r = S + (t + .5) * x, i = C + (e + .5) * x;
		j(n) ? P[n] = 2 : _(r, i, 0) ? P[n] = 3 : D[n] && (P[n] = 1);
	}
	for (let e of i.obstacles) for (let t = e.min[2]; t <= e.max[2] + 1e-9; t += x) for (let n = e.min[0]; n <= e.max[0] + 1e-9; n += x) {
		let e = E(n, t);
		e >= 0 && (P[e] = 2);
	}
	return i.grid = {
		cellM: x,
		x0: S,
		z0: C,
		cols: w,
		rows: T,
		cells: P
	}, i;
}
function dt(e, t, n, r) {
	let i = e.grid;
	if (!i) return "unknown";
	if (e.walls.some((e) => e.normal[0] * t + e.normal[1] * n - e.d < r)) return "blocked";
	let a = Math.ceil(r / i.cellM), o = Math.floor((t - i.x0) / i.cellM), s = Math.floor((n - i.z0) / i.cellM), c = 0, l = 0;
	for (let e = -a; e <= a; e++) for (let u = -a; u <= a; u++) {
		let a = i.x0 + (o + u + .5) * i.cellM, d = i.z0 + (s + e + .5) * i.cellM;
		if (Math.hypot(a - t, d - n) > r + i.cellM * .5) continue;
		let f = o + u, p = s + e;
		l++;
		let m = f >= 0 && p >= 0 && f < i.cols && p < i.rows ? i.cells[p * i.cols + f] : 0;
		if (m === 2 || m === 3) return "blocked";
		m !== 1 && c++;
	}
	return l && c / l <= .5 ? "free" : "unknown";
}
// ../../prototypes/visual-tracking/src/room-nav.ts
function ft(e, t = {}) {
	let n = e.grid;
	if (!n) return null;
	let r = t.agentRadiusM ?? .15, i = t.unknown ?? 3, { cols: a, rows: o, cellM: s } = n, c = new Float32Array(a * o).fill(1e9);
	for (let e = 0; e < c.length; e++) (n.cells[e] === 2 || n.cells[e] === 3) && (c[e] = 0);
	let l = s, u = s * Math.SQRT2, d = (e, t, n, r) => {
		if (n < 0 || t < 0 || n >= a || t >= o) return;
		let i = c[t * a + n] + r;
		i < c[e] && (c[e] = i);
	};
	for (let e = 0; e < o; e++) for (let t = 0; t < a; t++) {
		let n = e * a + t;
		d(n, e, t - 1, l), d(n, e - 1, t, l), d(n, e - 1, t - 1, u), d(n, e - 1, t + 1, u);
	}
	for (let e = o - 1; e >= 0; e--) for (let t = a - 1; t >= 0; t--) {
		let n = e * a + t;
		d(n, e, t + 1, l), d(n, e + 1, t, l), d(n, e + 1, t + 1, u), d(n, e + 1, t - 1, u);
	}
	let f = new Float32Array(a * o);
	for (let t = 0; t < o; t++) for (let o = 0; o < a; o++) {
		let l = t * a + o, u = n.x0 + (o + .5) * s, d = n.z0 + (t + .5) * s;
		c[l] - s * .5 < r || e.walls.some((e) => e.normal[0] * u + e.normal[1] * d - e.d < r) || (n.cells[l] === 1 ? f[l] = 1 : i !== "blocked" && (f[l] = i));
	}
	return {
		version: "room-nav-v0",
		cellM: s,
		x0: n.x0,
		z0: n.z0,
		cols: a,
		rows: o,
		agentRadiusM: r,
		cost: f
	};
}
var pt = (e, t, n) => [Math.floor((t - e.x0) / e.cellM), Math.floor((n - e.z0) / e.cellM)], mt = (e, t, n) => [e.x0 + (t + .5) * e.cellM, e.z0 + (n + .5) * e.cellM], q = (e, t, n) => t >= 0 && n >= 0 && t < e.cols && n < e.rows && e.cost[n * e.cols + t] > 0;
function ht(e, t, n) {
	let [r, i] = pt(e, t, n);
	return q(e, r, i);
}
function gt(e, t, n, r) {
	let [i, a] = pt(e, t, n);
	if (q(e, i, a)) return [i, a];
	let o = Math.ceil(r / e.cellM), s = null, c = 1e400;
	for (let t = -o; t <= o; t++) for (let n = -o; n <= o; n++) {
		if (!q(e, i + n, a + t)) continue;
		let o = n * n + t * t;
		o < c && Math.sqrt(o) * e.cellM <= r && (c = o, s = [i + n, a + t]);
	}
	return s;
}
function _t(e, t, n) {
	let r = Math.hypot(n[0] - t[0], n[1] - t[1]), i = Math.max(1, Math.ceil(r / (e.cellM * .25)));
	for (let r = 0; r <= i; r++) {
		let a = r / i, [o, s] = pt(e, t[0] + (n[0] - t[0]) * a, t[1] + (n[1] - t[1]) * a);
		if (!q(e, o, s)) return !1;
	}
	return !0;
}
function vt(e, t, n, r = .5) {
	let i = gt(e, t[0], t[1], r), a = gt(e, n[0], n[1], r);
	if (!i || !a) return null;
	let o = e.cols * e.rows, s = new Float64Array(o).fill(1e400), c = new Int32Array(o).fill(-1), l = new Uint8Array(o), u = (t, n) => {
		let r = Math.abs(t - a[0]), i = Math.abs(n - a[1]);
		return (Math.max(r, i) + (Math.SQRT2 - 1) * Math.min(r, i)) * e.cellM * 1;
	}, d = [], f = (e, t) => {
		d.push([e, t]);
		let n = d.length - 1;
		for (; n > 0;) {
			let e = n - 1 >> 1;
			if (d[e][0] <= d[n][0]) break;
			[d[e], d[n]] = [d[n], d[e]], n = e;
		}
	}, p = () => {
		let e = d[0], t = d.pop();
		if (d.length) {
			d[0] = t;
			let e = 0;
			for (;;) {
				let t = 2 * e + 1, n = t + 1, r = e;
				if (t < d.length && d[t][0] < d[r][0] && (r = t), n < d.length && d[n][0] < d[r][0] && (r = n), r === e) break;
				[d[r], d[e]] = [d[e], d[r]], e = r;
			}
		}
		return e;
	}, m = i[1] * e.cols + i[0], h = a[1] * e.cols + a[0];
	for (s[m] = 0, f(u(i[0], i[1]), m); d.length;) {
		let [, t] = p();
		if (l[t]) continue;
		if (l[t] = 1, t === h) break;
		let n = t % e.cols, r = (t - n) / e.cols;
		for (let i = -1; i <= 1; i++) for (let a = -1; a <= 1; a++) {
			if (!a && !i) continue;
			let o = n + a, l = r + i;
			if (!q(e, o, l) || a && i && (!q(e, n + a, r) || !q(e, n, r + i))) continue;
			let d = l * e.cols + o, p = (a && i ? Math.SQRT2 : 1) * e.cellM * .5 * (e.cost[t] + e.cost[d]), m = s[t] + p;
			m < s[d] && (s[d] = m, c[d] = t, f(m + u(o, l), d));
		}
	}
	if (!Number.isFinite(s[h])) return null;
	let g = [];
	for (let e = h; e !== -1; e = c[e]) g.push(e);
	g.reverse();
	let _ = g.map((t) => mt(e, t % e.cols, Math.floor(t / e.cols))), v = (t) => {
		let [n, r] = pt(e, t[0], t[1]);
		return e.cost[r * e.cols + n];
	}, y = (t, n) => {
		let r = Math.hypot(n[0] - t[0], n[1] - t[1]), i = Math.max(1, Math.ceil(r / (e.cellM * .25))), a = Math.max(v(t), v(n));
		for (let e = 0; e <= i; e++) {
			let r = e / i;
			if (v([t[0] + (n[0] - t[0]) * r, t[1] + (n[1] - t[1]) * r]) > a) return !1;
		}
		return !0;
	}, b = [_[0]], x = 0;
	for (; x < _.length - 1;) {
		let t = x + 1;
		for (let n = _.length - 1; n > x + 1; n--) if (_t(e, _[x], _[n]) && y(_[x], _[n])) {
			t = n;
			break;
		}
		b.push(_[t]), x = t;
	}
	let S = 0, C = 0;
	for (let e = 1; e < b.length; e++) {
		let t = b[e - 1], n = b[e], r = Math.hypot(n[0] - t[0], n[1] - t[1]);
		S += r, v([(t[0] + n[0]) / 2, (t[1] + n[1]) / 2]) > 1 && (C += r);
	}
	return {
		points: b,
		lengthM: S,
		unknownShare: S ? C / S : 0
	};
}
// ../../prototypes/visual-tracking/src/room-changes.ts
function yt(e, t, n) {
	let r = Math.floor((t - e.x0) / e.cellM), i = Math.floor((n - e.z0) / e.cellM);
	return r >= 0 && i >= 0 && r < e.cols && i < e.rows ? e.cells[i * e.cols + r] : 0;
}
function bt(e, t, n) {
	let r = new Uint8Array(t.length), i = [];
	for (let a = 0; a < t.length; a++) {
		if (!t[a] || r[a]) continue;
		let o = [a];
		r[a] = 1;
		let s = 0, c = 1e400, l = -1e400, u = 1e400, d = -1e400;
		for (; o.length;) {
			let n = o.pop(), i = n % e.cols, a = (n - i) / e.cols;
			s++, c = Math.min(c, i), l = Math.max(l, i), u = Math.min(u, a), d = Math.max(d, a);
			for (let n = -1; n <= 1; n++) for (let s = -1; s <= 1; s++) {
				let c = i + s, l = a + n;
				if (c < 0 || l < 0 || c >= e.cols || l >= e.rows) continue;
				let u = l * e.cols + c;
				t[u] && !r[u] && (r[u] = 1, o.push(u));
			}
		}
		let f = s * e.cellM * e.cellM;
		f < n.minAreaM2 || l - c + 1 < n.minCells || d - u + 1 < n.minCells || i.push({
			min: [e.x0 + c * e.cellM, e.z0 + u * e.cellM],
			max: [e.x0 + (l + 1) * e.cellM, e.z0 + (d + 1) * e.cellM],
			areaM2: f
		});
	}
	return i;
}
function xt(e, t, n = {}) {
	let r = e.grid, i = t.grid;
	if (!r || !i) return null;
	let a = {
		minAreaM2: n.minAreaM2 ?? .06,
		minCells: n.minCells ?? 2,
		moveSizeRatio: n.moveSizeRatio ?? .5
	}, o = new Uint8Array(i.cells.length), s = new Uint8Array(i.cells.length), c = 0;
	for (let e = 0; e < i.rows; e++) for (let t = 0; t < i.cols; t++) {
		let n = e * i.cols + t, a = i.cells[n], l = yt(r, i.x0 + (t + .5) * i.cellM, i.z0 + (e + .5) * i.cellM), u = (e) => e === 1 || e === 2;
		u(a) && u(l) && (c++, l === 1 && a === 2 && (o[n] = 1), l === 2 && a === 1 && (s[n] = 1));
	}
	let l = bt(i, o, a), u = bt(i, s, a), d = (e) => [(e.min[0] + e.max[0]) / 2, (e.min[1] + e.max[1]) / 2], f = [];
	u.forEach((e, t) => l.forEach((n, r) => {
		Math.min(e.areaM2, n.areaM2) / Math.max(e.areaM2, n.areaM2) >= a.moveSizeRatio && f.push({
			f: t,
			t: r,
			d: Math.hypot(d(e)[0] - d(n)[0], d(e)[1] - d(n)[1])
		});
	})), f.sort((e, t) => e.d - t.d);
	let p = /* @__PURE__ */ new Set(), m = /* @__PURE__ */ new Set(), h = [];
	for (let e of f) p.has(e.f) || m.has(e.t) || (p.add(e.f), m.add(e.t), h.push({
		from: u[e.f],
		to: l[e.t],
		distanceM: e.d
	}));
	return {
		appeared: l.filter((e, t) => !m.has(t)),
		removed: u.filter((e, t) => !p.has(t)),
		moved: h,
		comparedShare: c / i.cells.length
	};
}
// ../../prototypes/visual-tracking/src/room-occluder.ts
function St(e, t = {}) {
	let n = t.wallBackoffM ?? .06, r = t.obstacleShrinkM ?? .03, i = t.handedness === "lh" ? -1 : 1, a = [], o = [], s = e.floor?.y ?? 0, c = e.ceiling ? e.ceiling.y : s + (t.wallTopM ?? 2.5), l = (e, t, n) => (a.push(e, t, i * n), a.length / 3 - 1), u = (e, t, n, r) => o.push(e, t, n, e, n, r), d = 0;
	for (let t of e.walls) {
		let e = -t.normal[0] * n, r = -t.normal[1] * n, i = t.from[0] + e, a = t.from[1] + r, o = t.to[0] + e, f = t.to[1] + r;
		u(l(i, s, a), l(o, s, f), l(o, c, f), l(i, c, a)), d++;
	}
	let f = 0;
	for (let t of e.obstacles) {
		let e = t.min[0] + r, n = t.max[0] - r, i = t.min[2] + r, a = t.max[2] - r, o = t.max[1] - r;
		if (!(n > e && a > i && o > s)) continue;
		let c = [
			l(e, s, i),
			l(n, s, i),
			l(n, s, a),
			l(e, s, a),
			l(e, o, i),
			l(n, o, i),
			l(n, o, a),
			l(e, o, a)
		];
		u(c[4], c[5], c[6], c[7]), u(c[0], c[1], c[5], c[4]), u(c[1], c[2], c[6], c[5]), u(c[2], c[3], c[7], c[6]), u(c[3], c[0], c[4], c[7]), f++;
	}
	return {
		positions: new Float32Array(a),
		indices: new Uint32Array(o),
		walls: d,
		boxes: f
	};
}
// ../../prototypes/visual-tracking/src/room-arrange.ts
var J = (e) => {
	let t = Math.cos(e.yaw), n = Math.sin(e.yaw);
	return [
		t,
		-n,
		n,
		t
	];
};
function Y(e, t, n) {
	let r = J(e), i = J(t), a = t.x - e.x, o = t.z - e.z, s = [
		r[0],
		r[1],
		r[2],
		r[3],
		i[0],
		i[1],
		i[2],
		i[3]
	];
	for (let c = 0; c < 8; c += 2) {
		let l = s[c], u = s[c + 1], d = (e.hx + n / 2) * Math.abs(r[0] * l + r[1] * u) + (e.hz + n / 2) * Math.abs(r[2] * l + r[3] * u), f = (t.hx + n / 2) * Math.abs(i[0] * l + i[1] * u) + (t.hz + n / 2) * Math.abs(i[2] * l + i[3] * u);
		if (Math.abs(a * l + o * u) >= d + f) return !1;
	}
	return !0;
}
function Ct(e) {
	let [t, n, r, i] = J(e), a = [];
	for (let [o, s] of [
		[-1, -1],
		[1, -1],
		[1, 1],
		[-1, 1]
	]) a.push([e.x + o * e.hx * t + s * e.hz * r, e.z + o * e.hx * n + s * e.hz * i]);
	return a;
}
function wt(e, t) {
	let [, , n, r] = J(e);
	return {
		x: e.x + n * (e.hz + t / 2),
		z: e.z + r * (e.hz + t / 2),
		yaw: e.yaw,
		hx: e.hx,
		hz: t / 2
	};
}
function Tt(e, t) {
	let { cellM: n, x0: r, z0: i, cols: a, rows: o } = e.grid, [s, c, l, u] = J(t), d = Math.abs(s) * t.hx + Math.abs(l) * t.hz, f = Math.abs(c) * t.hx + Math.abs(u) * t.hz, p = Math.max(0, Math.floor((t.x - d - r) / n)), m = Math.min(a - 1, Math.floor((t.x + d - r) / n)), h = Math.max(0, Math.floor((t.z - f - i) / n)), g = Math.min(o - 1, Math.floor((t.z + f - i) / n)), _ = [], v = Math.floor((t.x - r) / n), y = Math.floor((t.z - i) / n), b = !1;
	for (let e = h; e <= g; e++) for (let o = p; o <= m; o++) {
		let d = r + (o + .5) * n - t.x, f = i + (e + .5) * n - t.z;
		Math.abs(d * s + f * c) <= t.hx && Math.abs(d * l + f * u) <= t.hz && (_.push(e * a + o), o === v && e === y && (b = !0));
	}
	return b || _.push(v >= 0 && y >= 0 && v < a && y < o ? y * a + v : -1), _;
}
var Et = .3;
function Dt(e, t, n) {
	let r = e.to[0] - e.from[0], i = e.to[1] - e.from[1], a = Math.sqrt(r * r + i * i);
	if (a < 1e-9) return 1e400;
	let o = ((t - e.from[0]) * r + (n - e.from[1]) * i) / a;
	return o < -.3 || o > a + Et ? 1e400 : e.normal[0] * t + e.normal[1] * n - e.d;
}
var Ot = (e, t) => Ct(t).every(([t, n]) => e.walls.every((e) => Dt(e, t, n) >= 0));
function kt(e, t, n, r) {
	let { cols: i, rows: a, cellM: o, x0: s, z0: c, cells: l } = e.grid, u = i * a, d = new Float64Array(u).fill(1e9);
	for (let e = 0; e < u; e++) (l[e] === 2 || l[e] === 3 || r && l[e] !== 1) && (d[e] = 0);
	for (let n of t) for (let t of Tt(e, n)) t >= 0 && (d[t] = 0);
	let f = o, p = o * Math.SQRT2, m = (e, t, n, r) => {
		if (n < 0 || t < 0 || n >= i || t >= a) return;
		let o = d[t * i + n] + r;
		o < d[e] && (d[e] = o);
	};
	for (let e = 0; e < a; e++) for (let t = 0; t < i; t++) {
		let n = e * i + t;
		m(n, e, t - 1, f), m(n, e - 1, t, f), m(n, e - 1, t - 1, p), m(n, e - 1, t + 1, p);
	}
	for (let e = a - 1; e >= 0; e--) for (let t = i - 1; t >= 0; t--) {
		let n = e * i + t;
		m(n, e, t + 1, f), m(n, e + 1, t, f), m(n, e + 1, t + 1, p), m(n, e + 1, t - 1, p);
	}
	let h = new Int32Array(u).fill(-1), g = new Uint8Array(u);
	for (let t = 0; t < a; t++) for (let r = 0; r < i; r++) {
		let a = t * i + r;
		if (d[a] - o * .5 < n) continue;
		let l = s + (r + .5) * o, u = c + (t + .5) * o;
		e.walls.some((e) => Dt(e, l, u) < n) || (g[a] = 1);
	}
	let _ = [], v = [];
	for (let e = 0; e < u; e++) {
		if (!g[e] || h[e] >= 0) continue;
		let t = _.length, n = 0;
		for (h[e] = t, v.push(e); v.length;) {
			let e = v.pop();
			n++;
			let r = e % i, o = (e - r) / i;
			for (let [e, n] of [
				[1, 0],
				[-1, 0],
				[0, 1],
				[0, -1]
			]) {
				let s = r + e, c = o + n;
				if (s < 0 || c < 0 || s >= i || c >= a) continue;
				let l = c * i + s;
				g[l] && h[l] < 0 && (h[l] = t, v.push(l));
			}
		}
		_.push(n);
	}
	return {
		label: h,
		sizes: _
	};
}
function At(e, t, n, r) {
	let i = e.grid, a = t.sizes.filter((e) => e >= n).length, o = t.sizes.reduce((e, t) => e + t, 0) * i.cellM * i.cellM, s = !0, c = -2;
	for (let [e, n] of r) {
		let r = Math.floor((e - i.x0) / i.cellM), a = Math.floor((n - i.z0) / i.cellM), o = Math.ceil(.5 / i.cellM), l = -1, u = 1e400;
		for (let e = -o; e <= o; e++) for (let n = -o; n <= o; n++) {
			let o = r + n, s = a + e;
			if (o < 0 || s < 0 || o >= i.cols || s >= i.rows) continue;
			let c = t.label[s * i.cols + o], d = n * n + e * e;
			c >= 0 && d < u && Math.sqrt(d) * i.cellM <= .5 && (u = d, l = c);
		}
		(l < 0 || c !== -2 && l !== c) && (s = !1), c = l;
	}
	return {
		big: a,
		area: o,
		keepOk: s
	};
}
var X = (e) => Math.round(e * 1e6), jt = (e) => {
	let t = e;
	for (; t > Math.PI;) t -= 2 * Math.PI;
	for (; t <= -Math.PI;) t += 2 * Math.PI;
	return t + 0;
}, Z = (e, t) => Math.sqrt(e * e + t * t);
function Mt(e, t, n = {}) {
	let r = n.walkwayM ?? .6, i = n.wallGapM ?? .02, a = n.spacingM ?? .05, o = n.unknown ?? "avoid", s = n.stepM ?? .1, c = n.maxWalkChecks ?? 150, l = Math.max(1, n.pickBest ?? 8), u = n.keepReachable ?? [], d = n.handedness === "lh" ? -1 : 1, f = e.floor?.y ?? 0, p = /* @__PURE__ */ new Map();
	for (let e of n.hints ?? []) p.has(e.id) || p.set(e.id, e);
	let m = e.grid;
	if (!m) return {
		version: "room-arrange-v0",
		placed: [],
		skipped: t.map((e) => ({
			id: e.id,
			reason: "no-floor"
		})),
		walkableM2: {
			before: 0,
			after: 0
		}
	};
	let h = Math.max(1, Math.round((n.minWalkAreaM2 ?? .3) / (m.cellM * m.cellM))), g = r / 2, _ = o === "blocked", v = t.map((e, t) => ({
		it: e,
		i: t,
		h: p.get(e.id)
	}));
	v.sort((e, t) => {
		let n = e.h?.order ?? 1e400, r = t.h?.order ?? 1e400;
		if (n !== r) return n < r ? -1 : 1;
		let i = e.it.priority ?? 0, a = t.it.priority ?? 0;
		if (i !== a) return a - i;
		let o = X(e.it.size[0] * e.it.size[2]), s = X(t.it.size[0] * t.it.size[2]);
		return o === s ? e.i - t.i : s - o;
	});
	for (let e = 0; e < v.length; e++) {
		let e = !1;
		for (let t = 0; t < v.length; t++) {
			let n = v[t].h, r = n?.near ?? n?.face;
			if (r === void 0) continue;
			let i = v.findIndex((e) => e.it.id === r);
			if (i > t) {
				let [n] = v.splice(t, 1);
				v.splice(i, 0, n), e = !0;
				break;
			}
		}
		if (!e) break;
	}
	let y = 0, b = 0, x = 0;
	for (let e = 0; e < m.rows; e++) for (let t = 0; t < m.cols; t++) m.cells[e * m.cols + t] === 1 && (y += m.x0 + (t + .5) * m.cellM, b += m.z0 + (e + .5) * m.cellM, x++);
	let S = x ? y / x : m.x0 + m.cols * m.cellM / 2, C = x ? b / x : m.z0 + m.rows * m.cellM / 2, w = 0, T = 0;
	for (let t of e.walls) {
		let e = Z(t.to[0] - t.from[0], t.to[1] - t.from[1]);
		e > T && (T = e, w = Math.atan2(t.normal[0], t.normal[1]));
	}
	let E = e.obstacles.map((e) => ({
		x: (e.min[0] + e.max[0]) / 2,
		z: (e.min[2] + e.max[2]) / 2,
		yaw: 0,
		hx: (e.max[0] - e.min[0]) / 2,
		hz: (e.max[2] - e.min[2]) / 2
	})), D = At(e, kt(e, [], g, _), h, u), O = (t) => {
		let n = [], r = [], p = /* @__PURE__ */ new Map(), v = [], y = [], b = D;
		for (let { it: x, h: T } of t) {
			if (T?.skip) {
				y.push({
					id: x.id,
					reason: "skipped"
				});
				continue;
			}
			let t = T?.kind ?? x.kind ?? "floor", D = x.size[0] / 2, O = x.size[2] / 2, k = Math.max(0, x.frontClearM ?? 0), A = T?.near === void 0 ? void 0 : p.get(T.near), j = T?.face === void 0 ? void 0 : p.get(T.face), M = [], N = (t, n, r) => {
				let i = r;
				A && (i -= 2 * Z(t.x - A.x, t.z - A.z)), T?.wall !== void 0 && n === T.wall && (i += 5);
				let a = Tt(e, t), s = 0;
				for (let e of a) (e < 0 || m.cells[e] !== 1) && s++;
				let c = s / a.length;
				o === "avoid" && (i -= 2 * c), M.push({
					rect: t,
					wall: n,
					score: i,
					idx: M.length,
					cells: a,
					unknown: c
				});
			};
			if (t === "wall" || t === "corner") {
				for (let n = 0; n < e.walls.length; n++) {
					let r = e.walls[n], a = r.to[0] - r.from[0], o = r.to[1] - r.from[1], c = Z(a, o);
					if (c < 2 * D) continue;
					let l = a / c, u = o / c, d = r.normal[0] * r.from[0] + r.normal[1] * r.from[1] - r.d, f = r.from[0] - d * r.normal[0], p = r.from[1] - d * r.normal[1], m = Math.atan2(r.normal[0], r.normal[1]), h = Math.floor((c - 2 * D) / s + 1e-9);
					for (let e = 0; e <= h; e++) {
						let a = D + (h ? e * (c - 2 * D) / h : (c - 2 * D) / 2), o = f + l * a + r.normal[0] * (O + i), s = p + u * a + r.normal[1] * (O + i), d = t === "wall" ? -.5 * Math.abs(a - c / 2) : -3 - Math.min(a - D, c - D - a);
						N({
							x: o,
							z: s,
							yaw: m,
							hx: D,
							hz: O
						}, n, d);
					}
				}
				if (t === "corner") for (let t = 0; t < e.walls.length; t++) for (let n = 0; n < e.walls.length; n++) {
					if (t === n) continue;
					let r = e.walls[t], a = e.walls[n], o = r.normal[0] * a.normal[1] - r.normal[1] * a.normal[0];
					if (Math.abs(o) < .7) continue;
					let s = (r.d * a.normal[1] - a.d * r.normal[1]) / o, c = (r.normal[0] * a.d - a.normal[0] * r.d) / o, l = (e) => {
						let t = e.to[0] - e.from[0], n = e.to[1] - e.from[1], r = t * t + n * n, i = r > 0 ? Math.max(0, Math.min(1, ((s - e.from[0]) * t + (c - e.from[1]) * n) / r)) : 0;
						return Z(s - (e.from[0] + i * t), c - (e.from[1] + i * n));
					};
					l(r) > 1 || l(a) > 1 || N({
						x: s + r.normal[0] * (O + i) + a.normal[0] * (D + i),
						z: c + r.normal[1] * (O + i) + a.normal[1] * (D + i),
						yaw: Math.atan2(r.normal[0], r.normal[1]),
						hx: D,
						hz: O
					}, t, 0);
				}
			} else {
				let n = m.x0, r = m.z0, i = Math.floor(m.cols * m.cellM / s), a = Math.floor(m.rows * m.cellM / s);
				for (let c = 0; c < a; c++) for (let a = 0; a < i; a++) {
					let i = n + (a + .5) * s, l = r + (c + .5) * s, u = m.cells[Math.floor((l - r) / m.cellM) * m.cols + Math.floor((i - n) / m.cellM)];
					if (u === 2 || u === 3 || u !== 1 && o !== "allow") continue;
					let d = 1e400;
					for (let t of e.walls) d = Math.min(d, Dt(t, i, l));
					let f = t === "center" ? -Z(i - S, l - C) : Number.isFinite(d) ? -Math.max(0, d - Math.max(D, O) - .3) : 0;
					j ? N({
						x: i,
						z: l,
						yaw: Math.atan2(j.x - i, j.z - l),
						hx: D,
						hz: O
					}, null, f) : (N({
						x: i,
						z: l,
						yaw: w,
						hx: D,
						hz: O
					}, null, f), N({
						x: i,
						z: l,
						yaw: w + Math.PI / 2,
						hx: D,
						hz: O
					}, null, f - .01));
				}
			}
			M.sort((e, t) => {
				let n = X(t.score) - X(e.score);
				return n === 0 ? e.idx - t.idx : n;
			});
			let P = 0, F = "no-space", I = null, ee = 0;
			for (let t of M) {
				let i = t.rect;
				if (!Ot(e, i) || t.cells.some((e) => e >= 0 && (m.cells[e] === 2 || m.cells[e] === 3)) || t.unknown > 0 && (o === "blocked" || o === "avoid" && t.unknown > .5) || E.some((e) => Y(i, e, a)) || n.some((e) => Y(i, e, a)) || r.some((e) => Y(i, e, 0))) continue;
				let s = null;
				if (k > 0 && (s = wt(i, k), !Ot(e, s) || Tt(e, s).some((e) => e >= 0 && (m.cells[e] === 2 || m.cells[e] === 3)) || E.some((e) => Y(s, e, 0)) || n.some((e) => Y(s, e, 0)))) continue;
				if (P >= c) {
					I || (F = "walkway");
					break;
				}
				P++;
				let d = At(e, kt(e, [...n, i], g, _), h, u);
				if (d.big > b.big || b.keepOk && !d.keepOk) {
					F = "walkway";
					continue;
				}
				let f = t.score + d.area;
				if ((!I || X(f) > X(I.value)) && (I = {
					c: t,
					front: s,
					after: d,
					value: f
				}), ++ee >= l) break;
			}
			if (I) {
				let { c: e, front: i, after: a } = I, o = e.rect;
				b = a, n.push(o), i && r.push(i), p.set(x.id, o);
				let s = jt(d > 0 ? o.yaw : Math.PI - o.yaw);
				v.push({
					id: x.id,
					kind: t,
					position: [
						o.x,
						f,
						d * o.z + 0
					],
					yawRad: s,
					rotation: [
						0,
						Math.sin(s / 2),
						0,
						Math.cos(s / 2)
					],
					footprint: Ct(o).map(([e, t]) => [e, d * t + 0]),
					wall: e.wall,
					unknownShare: e.unknown
				});
			} else y.push({
				id: x.id,
				reason: F
			});
		}
		return {
			version: "room-arrange-v0",
			placed: v,
			skipped: y,
			walkableM2: {
				before: D.area,
				after: b.area
			}
		};
	}, k = v, A = O(k), j = /* @__PURE__ */ new Set();
	for (let e = 0; e < v.length; e++) {
		let e = A.skipped.find((e) => (e.reason === "no-space" || e.reason === "walkway") && !j.has(e.id));
		if (!e) break;
		j.add(e.id);
		let t = k.findIndex((t) => t.it.id === e.id), n = [k[t], ...k.filter((e, n) => n !== t)], r = O(n);
		r.placed.length > A.placed.length && (A = r, k = n);
	}
	return A;
}
var Nt = {
	type: "object",
	properties: { hints: {
		type: "array",
		items: {
			type: "object",
			properties: {
				id: { type: "string" },
				kind: {
					type: "string",
					enum: [
						"wall",
						"corner",
						"center",
						"floor"
					]
				},
				wall: {
					type: "integer",
					minimum: 0
				},
				near: { type: "string" },
				face: { type: "string" },
				skip: { type: "boolean" },
				order: { type: "integer" }
			},
			required: ["id"],
			additionalProperties: !1
		}
	} },
	required: ["hints"],
	additionalProperties: !1
}, Q = (e) => (Math.round(e * 100) / 100).toString();
function Pt(e, t, n = "") {
	let r = [];
	if (r.push("You arrange virtual items in a real room for an AR game. Choose a pleasant, practical layout."), r.push("Code checks geometry (walls, real furniture, walkways); you only give style hints."), r.push(""), r.push("Room (metres, floor plane x/z):"), e.walls.forEach((e, t) => {
		let n = Z(e.to[0] - e.from[0], e.to[1] - e.from[1]);
		r.push(`- wall ${t}: ${Q(n)} m long, from (${Q(e.from[0])}, ${Q(e.from[1])}) to (${Q(e.to[0])}, ${Q(e.to[1])})`);
	}), e.obstacles.forEach((t, n) => {
		r.push(`- real furniture ${n}: ${Q(t.max[0] - t.min[0])} x ${Q(t.max[2] - t.min[2])} m, ${Q(t.max[1] - (e.floor?.y ?? 0))} m high, centre (${Q((t.min[0] + t.max[0]) / 2)}, ${Q((t.min[2] + t.max[2]) / 2)})`);
	}), e.grid) {
		let t = e.grid.cells.reduce((e, t) => e + +(t === 1), 0) * e.grid.cellM * e.grid.cellM;
		r.push(`- free floor seen: ${Q(t)} m2`);
	}
	r.push(""), r.push("Items (width x depth x height, m):");
	for (let e of t) {
		let t = e.tags?.length ? `, tags: ${e.tags.join(", ")}` : "";
		r.push(`- ${JSON.stringify(e.id)}: ${Q(e.size[0])} x ${Q(e.size[2])} x ${Q(e.size[1])}, kind ${e.kind ?? "floor"}${t}`);
	}
	return n.trim() && (r.push(""), r.push(`Wish: ${n.trim()}`)), r.push(""), r.push("Answer with JSON only: {\"hints\":[{\"id\":\"...\",\"kind\":\"wall|corner|center|floor\",\"wall\":0,\"near\":\"other id\",\"face\":\"other id\",\"skip\":false,\"order\":0}]}."), r.push("All fields but id are optional. kind: wall = back against a wall, corner, center = middle of the room, floor = out of the way. order: lower is placed first. skip: leave it out (too many items, does not fit the style)."), r.join("\n");
}
function Ft(e, t, n) {
	let r = [], i = new Set(t.map((e) => e.id)), a = e.indexOf("{"), o = e.lastIndexOf("}"), s;
	try {
		s = a >= 0 && o > a ? JSON.parse(e.slice(a, o + 1)) : void 0;
	} catch {
		s = void 0;
	}
	let c = s && typeof s == "object" && Array.isArray(s.hints) ? s.hints : null;
	if (!c) return {
		hints: [],
		warnings: ["no JSON with a \"hints\" array"]
	};
	let l = /* @__PURE__ */ new Set([
		"wall",
		"corner",
		"center",
		"floor"
	]), u = [], d = /* @__PURE__ */ new Set();
	for (let e of c) {
		if (!e || typeof e != "object") {
			r.push("hint is not an object");
			continue;
		}
		let t = e, a = t.id;
		if (typeof a != "string" || !i.has(a)) {
			r.push(typeof a == "string" ? `unknown item ${JSON.stringify(a)}` : "hint without a string id");
			continue;
		}
		if (d.has(a)) {
			r.push(`${a}: repeated, first kept`);
			continue;
		}
		d.add(a);
		let o = { id: a };
		t.kind !== void 0 && (typeof t.kind == "string" && l.has(t.kind) ? o.kind = t.kind : r.push(`${a}: bad kind`)), t.wall !== void 0 && (typeof t.wall == "number" && Number.isInteger(t.wall) && t.wall >= 0 && t.wall < n.walls.length ? o.wall = t.wall : r.push(`${a}: no such wall`));
		for (let e of ["near", "face"]) {
			let n = t[e];
			n != null && (typeof n == "string" && i.has(n) && n !== a ? o[e] = n : r.push(`${a}: bad ${e}`));
		}
		t.skip !== void 0 && (typeof t.skip == "boolean" ? o.skip = t.skip : r.push(`${a}: bad skip`)), t.order !== void 0 && (typeof t.order == "number" && Number.isFinite(t.order) ? o.order = t.order : r.push(`${a}: bad order`)), u.push(o);
	}
	return {
		hints: u,
		warnings: r
	};
}
// ../../prototypes/visual-tracking/src/room-colliders.ts
function It(e, t = {}) {
	let n = t.thicknessM ?? .2, r = t.wallExtendM ?? .15, i = t.obstacleGrowM ?? .02, a = t.floorMarginM ?? 1, o = t.handedness === "lh" ? -1 : 1, s = e.floor?.y ?? 0, c = e.ceiling ? e.ceiling.y : s + (t.wallTopM ?? 2.5), l = [], u = (e, t, n, r) => {
		let i = o * r;
		l.push({
			kind: e,
			center: [
				t[0],
				t[1],
				o * t[2]
			],
			halfExtents: n,
			yawRad: i,
			rotation: [
				0,
				Math.sin(i / 2),
				0,
				Math.cos(i / 2)
			]
		});
	}, d = 1e400, f = -1e400, p = 1e400, m = -1e400, h = (e, t) => {
		d = Math.min(d, e), f = Math.max(f, e), p = Math.min(p, t), m = Math.max(m, t);
	};
	for (let t of e.walls) h(t.from[0], t.from[1]), h(t.to[0], t.to[1]);
	for (let t of e.obstacles) h(t.min[0], t.min[2]), h(t.max[0], t.max[2]);
	e.grid && (h(e.grid.x0, e.grid.z0), h(e.grid.x0 + e.grid.cols * e.grid.cellM, e.grid.z0 + e.grid.rows * e.grid.cellM)), Number.isFinite(d) || (d = p = -2, f = m = 2);
	let g = (d + f) / 2, _ = (p + m) / 2, v = (f - d) / 2 + a, y = (m - p) / 2 + a;
	e.floor && u("floor", [
		g,
		s - n / 2,
		_
	], [
		v,
		n / 2,
		y
	], 0), e.ceiling && u("ceiling", [
		g,
		e.ceiling.y + n / 2,
		_
	], [
		v,
		n / 2,
		y
	], 0);
	for (let t of e.walls) {
		let e = t.to[0] - t.from[0], i = t.to[1] - t.from[1], a = Math.hypot(e, i);
		if (a < 1e-6) continue;
		let o = (t.from[0] + t.to[0]) / 2, l = (t.from[1] + t.to[1]) / 2, d = t.normal[0] * o + t.normal[1] * l - t.d, f = o - d * t.normal[0] - n / 2 * t.normal[0], p = l - d * t.normal[1] - n / 2 * t.normal[1], m = Math.atan2(-i / a, e / a);
		u("wall", [
			f,
			(s + c) / 2,
			p
		], [
			a / 2 + r,
			(c - s) / 2,
			n / 2
		], m);
	}
	for (let t of e.obstacles) {
		let e = [
			t.min[0] - i,
			Math.max(s, t.min[1] - i),
			t.min[2] - i
		], n = [
			t.max[0] + i,
			t.max[1] + i,
			t.max[2] + i
		];
		u("obstacle", [
			(e[0] + n[0]) / 2,
			(e[1] + n[1]) / 2,
			(e[2] + n[2]) / 2
		], [
			(n[0] - e[0]) / 2,
			(n[1] - e[1]) / 2,
			(n[2] - e[2]) / 2
		], 0);
	}
	return l;
}
function Lt(e, t) {
	let n = t[0] - e.center[0], r = t[1] - e.center[1], i = t[2] - e.center[2], a = Math.cos(e.yawRad), o = Math.sin(e.yawRad), s = n * a - i * o, c = n * o + i * a;
	return Math.abs(s) <= e.halfExtents[0] && Math.abs(r) <= e.halfExtents[1] && Math.abs(c) <= e.halfExtents[2];
}
// ../../prototypes/visual-tracking/src/scan-coverage.ts
var Rt = {
	sectors: 8,
	minViews: 2,
	farM: 2.2,
	nearM: 1.6,
	minPoints: 10,
	tanX: .6,
	tanY: .45
};
function zt(e) {
	return l(c(e.R), [
		0,
		0,
		1
	]);
}
function Bt(e) {
	return Math.atan2(e[0], -e[2]) * 180 / Math.PI;
}
var Vt = (e) => {
	let t = ((e + 180) % 360 + 360) % 360 - 180;
	return t === -180 && (t = 180), t;
};
function Ht(e, t) {
	let n = 360 / t;
	return (Math.round(e / n) % t + t) % t;
}
function Ut(e, t, n) {
	let r = [];
	for (let i of t) {
		let t = _(e, i);
		t[2] < .2 || Math.abs(t[0] / t[2]) > n.tanX || Math.abs(t[1] / t[2]) > n.tanY || r.push(t[2]);
	}
	return r.length < n.minPoints ? null : (r.sort((e, t) => e - t), r[r.length >> 1]);
}
function Wt(e, t, n = {}) {
	let r = {
		...Rt,
		...n
	}, i = r.sectors, a = Array.from({ length: i }, (e, t) => ({
		yawDeg: Vt(t * 360 / i),
		views: 0,
		near: !1,
		far: !1
	}));
	for (let n of e) {
		let e = zt(n);
		if (Math.abs(e[1]) > .85) continue;
		let o = Ut(n, t, r);
		if (o === null) continue;
		let s = a[Ht(Bt(e), i)];
		s.views++, o <= r.nearM && (s.near = !0), o >= r.farM && (s.far = !0);
	}
	return {
		sectors: a,
		score: a.reduce((e, t) => e + (t.views >= r.minViews ? .5 : 0) + (t.near ? .25 : 0) + (t.far ? .25 : 0), 0) / i
	};
}
function Gt(e, t, n = {}) {
	let r = {
		...Rt,
		...n
	}, i = e.sectors.length, a = Bt(zt(t)), o = Ht(a, i), s = e.sectors[o];
	if (s.views >= r.minViews && !s.far) return {
		kind: "step-back",
		turnDeg: 0,
		sector: o
	};
	if (s.views >= r.minViews && !s.near) return {
		kind: "step-closer",
		turnDeg: 0,
		sector: o
	};
	if (s.views < r.minViews) return {
		kind: "keep-looking",
		turnDeg: 0,
		sector: o
	};
	let c = -1, l = 0;
	for (let t = 0; t < i; t++) {
		let n = e.sectors[t];
		if (n.views >= r.minViews && n.near && n.far) continue;
		let i = Vt(n.yawDeg - a);
		(c < 0 || Math.abs(i) < Math.abs(l)) && (c = t, l = i);
	}
	return c < 0 ? {
		kind: "done",
		turnDeg: 0,
		sector: -1
	} : {
		kind: l > 0 ? "turn-right" : "turn-left",
		turnDeg: l,
		sector: c
	};
}
// ../../prototypes/visual-tracking/src/image.ts
var Kt = (e, t) => ({
	w: e,
	h: t,
	d: new Float32Array(e * t)
});
function qt(e, t = 1, n) {
	let { w: r, h: i } = e, a = Float32Array.from(e.d), o = new Float32Array(r * i);
	for (let e = 0; e < t; e++) {
		for (let e = 0; e < i; e++) {
			let t = e * r;
			o[t] = (3 * a[t] + a[t + 1]) / 4;
			for (let e = 1; e < r - 1; e++) o[t + e] = (a[t + e - 1] + 2 * a[t + e] + a[t + e + 1]) / 4;
			o[t + r - 1] = (a[t + r - 2] + 3 * a[t + r - 1]) / 4;
		}
		for (let e = 0; e < r; e++) {
			a[e] = (3 * o[e] + o[r + e]) / 4;
			for (let t = 1; t < i - 1; t++) a[t * r + e] = (o[(t - 1) * r + e] + 2 * o[t * r + e] + o[(t + 1) * r + e]) / 4;
			a[(i - 1) * r + e] = (o[(i - 2) * r + e] + 3 * o[(i - 1) * r + e]) / 4;
		}
	}
	let s = n && n.w === r && n.h === i ? n : Kt(r, i);
	return s.d.set(a), s;
}
function Jt(e, t, n) {
	let r = e.w, i = t < 0 ? 0 : t > r - 1.001 ? r - 1.001 : t, a = n < 0 ? 0 : n > e.h - 1.001 ? e.h - 1.001 : n, o = i | 0, s = a | 0, c = i - o, l = a - s, u = s * r + o, d = e.d;
	return (1 - l) * ((1 - c) * d[u] + c * d[u + 1]) + l * ((1 - c) * d[u + r] + c * d[u + r + 1]);
}
function Yt(e, t) {
	let n = Math.round(e.w / t), r = Math.round(e.h / t), i = Kt(n, r);
	for (let a = 0; a < r; a++) for (let r = 0; r < n; r++) i.d[a * n + r] = Jt(e, (r + .5) * t - .5, (a + .5) * t - .5);
	return i;
}
function Xt(e) {
	let t = e >>> 0;
	return () => {
		t = t + 0x6d2b79f5 >>> 0;
		let e = t;
		return e = Math.imul(e ^ e >>> 15, e | 1), e ^= e + Math.imul(e ^ e >>> 7, e | 61), ((e ^ e >>> 14) >>> 0) / 4294967296;
	};
}
var Zt = (() => {
	let e = Xt(741871), t = () => {
		let t = Math.max(e(), 1e-12);
		return Math.sqrt(-2 * Math.log(t)) * Math.cos(2 * Math.PI * e());
	}, n = /* @__PURE__ */ new Int8Array(1024);
	for (let e = 0; e < n.length; e++) {
		let r = 0;
		do
			r = Math.round(t() * 6);
		while (Math.abs(r) > 13);
		n[e] = r;
	}
	return n;
})();
function Qt(e, t, n) {
	let r = 0, i = 0, a = Math.round(t), o = Math.round(n);
	for (let t = -15; t <= 15; t++) {
		let n = Math.floor(Math.sqrt(225 - t * t)), s = (o + t) * e.w;
		for (let o = -n; o <= n; o++) {
			let n = e.d[s + a + o];
			r += o * n, i += t * n;
		}
	}
	return Math.atan2(i, r);
}
var $t = (e, t, n) => t >= 17 && n >= 17 && t < e.w - 15 - 2 && n < e.h - 15 - 2;
function en(e, t, n, r = /* @__PURE__ */ new Uint32Array(8)) {
	let i = Qt(e, t, n), a = Math.cos(i), o = Math.sin(i);
	r.fill(0);
	let s = Zt;
	for (let i = 0; i < 256; i++) {
		let c = s[4 * i], l = s[4 * i + 1], u = s[4 * i + 2], d = s[4 * i + 3];
		Jt(e, t + a * c - o * l, n + o * c + a * l) < Jt(e, t + a * u - o * d, n + o * u + a * d) && (r[i >> 5] = r[i >> 5] | 1 << (i & 31));
	}
	return r;
}
function tn(e) {
	return e -= e >>> 1 & 0x55555555, e = (e & 858993459) + (e >>> 2 & 858993459), Math.imul(e + (e >>> 4) & 0xf0f0f0f, 16843009) >>> 24 & 255;
}
function nn(e, t, n, r) {
	let i = 0;
	for (let a = 0; a < 8; a++) i += tn(e[t + a] ^ n[r + a]);
	return i;
}
function rn(e, t, n = 64, r = .8) {
	let i = e.length / 8, a = t.length / 8, o = new Int32Array(i).fill(-1), s = new Int32Array(i).fill(1 << 30), c = new Int32Array(i).fill(1 << 30), l = new Int32Array(a).fill(-1), u = new Int32Array(a).fill(1 << 30);
	for (let n = 0; n < i; n++) for (let r = 0; r < a; r++) {
		let i = nn(e, n * 8, t, r * 8);
		i < s[n] ? (c[n] = s[n], s[n] = i, o[n] = r) : i < c[n] && (c[n] = i), i < u[r] && (u[r] = i, l[r] = n);
	}
	let d = [];
	for (let e = 0; e < i; e++) {
		let t = o[e];
		t < 0 || s[e] > n || s[e] >= r * c[e] || l[t] !== e || d.push({
			q: e,
			t,
			dist: s[e]
		});
	}
	return d;
}
// ../../prototypes/visual-tracking/src/features.ts
function an(e, t = 2, n) {
	let { w: r, h: i, d: a } = e, o = r + 1, s = new Float64Array(o * (i + 1)), c = new Float64Array(o * (i + 1)), l = new Float64Array(o * (i + 1));
	for (let e = 0; e < i; e++) {
		let t = 0, n = 0, u = 0;
		for (let d = 0; d < r; d++) {
			let f = 0, p = 0;
			if (d > 0 && d < r - 1 && e > 0 && e < i - 1) {
				let t = e * r + d;
				f = .5 * (a[t + 1] - a[t - 1]), p = .5 * (a[t + r] - a[t - r]);
			}
			t += f * f, n += p * p, u += f * p;
			let m = (e + 1) * o + d + 1;
			s[m] = s[m - o] + t, c[m] = c[m - o] + n, l[m] = l[m - o] + u;
		}
	}
	let u = n && n.w === r && n.h === i ? n.s : new Float32Array(r * i);
	u.fill(0);
	let d = (2 * t + 1) ** 2, f = (e, t, n, r, i) => e[i * o + r] - e[n * o + r] - e[i * o + t] + e[n * o + t];
	for (let e = t + 1; e < i - t - 1; e++) for (let n = t + 1; n < r - t - 1; n++) {
		let i = n - t, a = e - t, o = n + t + 1, p = e + t + 1, m = f(s, i, a, o, p) / d, h = f(c, i, a, o, p) / d, g = f(l, i, a, o, p) / d;
		u[e * r + n] = .5 * (m + h) - Math.sqrt(.25 * (m - h) * (m - h) + g * g);
	}
	return {
		w: r,
		h: i,
		s: u
	};
}
var on = (e, t, n) => ({
	cols: Math.ceil(e / n),
	rows: Math.ceil(t / n)
});
function sn(e, t = {}, n) {
	let r = t.cell ?? 24, i = t.radius ?? 2, a = t.minScore ?? 60, o = Math.max(t.border ?? 8, i + 2), s = n ?? an(e, i), { cols: c, rows: l } = on(e.w, e.h, r), u = [];
	for (let n = 0; n < l; n++) for (let i = 0; i < c; i++) {
		if (t.occupied && t.occupied[n * c + i]) continue;
		let l = a, d = -1, f = -1, p = Math.min(e.w - o, (i + 1) * r), m = Math.min(e.h - o, (n + 1) * r);
		for (let t = Math.max(o, n * r); t < m; t++) for (let n = Math.max(o, i * r); n < p; n++) {
			let r = s.s[t * e.w + n];
			if (r <= l) continue;
			let i = t * e.w + n, a = s.s;
			r < a[i - 1] || r < a[i + 1] || r < a[i - e.w] || r < a[i + e.w] || r < a[i - e.w - 1] || r < a[i - e.w + 1] || r < a[i + e.w - 1] || r < a[i + e.w + 1] || (l = r, d = n, f = t);
		}
		d >= 0 && u.push({
			x: d,
			y: f,
			score: l
		});
	}
	return u.sort((e, t) => t.score - e.score), t.max ? u.slice(0, t.max) : u;
}
// ../../prototypes/visual-tracking/src/place-print.ts
function cn(e, t) {
	let n = t.levels ?? 4, r = t.scaleStep ?? 1.25, i = [], a = [], o = /* @__PURE__ */ new Uint32Array(8);
	for (let s = 0; s < n; s++) {
		let n = r ** s, c = s === 0 ? e : Yt(e, n);
		if (c.w < 64 || c.h < 64) break;
		let l = Math.round((t.maxCorners ?? 600) / (s === 0 ? 1.6 : 1.6 * n * n)), u = sn(c, {
			cell: t.cell ?? 12,
			minScore: 40,
			max: Math.max(40, l),
			border: 18
		}), d = qt(c, 2);
		for (let e of u) if ($t(d, e.x, e.y)) {
			en(d, e.x, e.y, o), i.push((e.x + .5) * n - .5, (e.y + .5) * n - .5);
			for (let e of o) a.push(e);
		}
	}
	return {
		pts: new Float32Array(i),
		desc: new Uint32Array(a)
	};
}
function ln(e, t, n, r = {}) {
	return {
		version: "place-print-v0",
		K: t,
		camFromMap: n,
		...cn(e, r)
	};
}
var un = (e) => e.pts.byteLength + e.desc.byteLength + 72, dn = (e, t) => Math.atan2(S(u(e, t)), i(e, t));
function fn(e, t) {
	let [n, r, i, a, o, s, c, l, u] = e, d = o * u - s * l, f = -(a * u - s * c), p = a * l - o * c, m = n * d + r * f + i * p, h = Math.max(...e.map(Math.abs), 1e-12);
	if (Math.abs(m) < 1e-9 * h ** 3) return null;
	let g = [
		d,
		-(r * u - i * l),
		r * s - i * o,
		f,
		n * u - i * c,
		-(n * s - i * a),
		p,
		-(n * l - r * c),
		n * o - r * a
	];
	return [
		(g[0] * t[0] + g[1] * t[1] + g[2] * t[2]) / m,
		(g[3] * t[0] + g[4] * t[1] + g[5] * t[2]) / m,
		(g[6] * t[0] + g[7] * t[1] + g[8] * t[2]) / m
	];
}
function pn(e, t) {
	let n = [
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0
	], r = [
		0,
		0,
		0
	];
	return e.forEach((e, i) => {
		let a = t ? t[i] : 1;
		for (let t = 0; t < 3; t++) for (let i = 0; i < 3; i++) {
			let o = (+(t === i) - e.dir[t] * e.dir[i]) * a;
			n[t * 3 + i] = n[t * 3 + i] + o, r[t] = r[t] + o * e.origin[i];
		}
	}), fn(n, r);
}
function mn(e, t = .07, n = .03, r = 10) {
	if (e.length < 2) return null;
	let a = 0;
	for (let t = 0; t < e.length; t++) for (let n = t + 1; n < e.length; n++) a = Math.max(a, dn(e[t].dir, e[n].dir));
	if (a < t) return null;
	let o = pn(e);
	if (!o) return null;
	for (let t of e) {
		let e = C(o, t.origin), a = S(e);
		if (i(e, t.dir) <= 0 || a > r || a < .2 || dn(e, t.dir) > n) return null;
	}
	return o;
}
function hn(e, t) {
	let n = mn(e, t);
	if (n || e.length < 3) return n;
	let r = null;
	for (let n = 0; n < e.length; n++) for (let i = n + 1; i < e.length; i++) {
		let a = mn([e[n], e[i]], t);
		if (!a) continue;
		let o = e.filter((r) => mn([
			e[n],
			e[i],
			r
		], t) !== null);
		(!r || o.length > r.n) && (r = {
			x: mn(o, t) ?? a,
			n: o.length
		});
	}
	return r && r.n >= 3 ? r.x : null;
}
var gn = (e, t) => {
	let n = Math.cos(e), r = Math.sin(e);
	return [
		n * t[0] + r * t[2],
		t[1],
		-r * t[0] + n * t[2]
	];
};
function _n(e, t, n = {}) {
	let r = t.length;
	if (r < 6) return null;
	let a = n.inlierAngle ?? .03, o = n.seed ?? 12345, s = () => (o = o * 0x41c64e6d + 12345 & 0x7fffffff) / 0x7fffffff, c = [], l = Math.min(n.pairs ?? 40, r * (r - 1) / 2);
	for (; c.length < l;) {
		let e = Math.floor(s() * r), t = Math.floor(s() * r);
		e !== t && c.push([e, t]);
	}
	let u = (e, n, r) => pn(n.map((n) => ({
		origin: t[n].world,
		dir: gn(e, t[n].dir)
	})), r), d = (e, t, n) => {
		let r = C(n.world, t), a = gn(e, n.dir);
		return i(r, a) <= 0 ? Math.PI : dn(r, a);
	}, f = (e, n) => {
		let r = 0, i = 0, o = 0;
		for (let s of t) {
			let t = d(e, n, s);
			t < a ? (r++, i += t, o += t * t) : o += a * a;
		}
		return {
			inl: r,
			err: r ? i / r : Math.PI,
			cost: o
		};
	}, p = null;
	for (let e = 0; e < 180; e++) {
		let t = -Math.PI + e * 2 * Math.PI / 180;
		for (let [e, n] of c) {
			let r = u(t, [e, n]);
			if (!r) continue;
			let i = f(t, r);
			(!p || i.cost < p.cost) && (p = {
				yaw: t,
				p: r,
				inl: i.inl,
				err: i.err,
				cost: i.cost
			});
		}
	}
	if (!p || p.inl < 6) return null;
	let m = p;
	for (let e of [
		.05,
		.01,
		.002
	]) {
		let n = m, r = t.map((e, t) => d(n.yaw, n.p, e) < a * 1.5 ? t : -1).filter((e) => e >= 0), i = r.map((e) => 1 / Math.max(.25, S(C(t[e].world, n.p)) ** 2));
		for (let t = n.yaw - e; t <= n.yaw + e + 1e-9; t += e / 10) {
			let e = u(t, r, i);
			if (!e) continue;
			let n = f(t, e);
			n.cost < m.cost && (m = {
				yaw: t,
				p: e,
				inl: n.inl,
				err: n.err,
				cost: n.cost
			});
		}
	}
	let h = Math.atan2(Math.sin(m.yaw), Math.cos(m.yaw));
	return {
		yaw: h,
		t: C(m.p, gn(h, e)),
		inliers: m.inl,
		errRad: m.err
	};
}
var vn = class {
	prints;
	frames = 0;
	o;
	constructor(e, t = {}) {
		this.o = {
			minSpots: t.minSpots ?? 10,
			minParallax: t.minParallax ?? .07,
			maxRays: t.maxRays ?? 8,
			liveCorners: t.liveCorners ?? 500
		}, this.prints = e.map((e) => {
			let t = d(e.camFromMap), n = [];
			for (let r = 0; r < e.pts.length / 2; r++) n.push(o(l(t.R, [
				(e.pts[2 * r] - e.K.cx) / e.K.fx,
				(e.pts[2 * r + 1] - e.K.cy) / e.K.fy,
				1
			])));
			return {
				p: e,
				centre: x(e.camFromMap),
				dirs: n,
				rays: /* @__PURE__ */ new Map(),
				lastSolve: -10
			};
		});
	}
	addFrame(e, t, n) {
		this.frames++;
		let r = cn(e, { maxCorners: this.o.liveCorners });
		if (r.pts.length / 2 < 20) return {
			spots: 0,
			fix: null
		};
		let i = x(n), a = c(n.R), s = 0, u = -1, d = 0;
		if (this.prints.forEach((e, n) => {
			for (let n of rn(e.p.desc, r.desc)) {
				let s = e.rays.get(n.q) ?? [], c = s[s.length - 1];
				c && S(C(c.origin, i)) < .03 || (s.push({
					origin: i,
					dir: o(l(a, [
						(r.pts[2 * n.t] - t.cx) / t.fx,
						(r.pts[2 * n.t + 1] - t.cy) / t.fy,
						1
					]))
				}), s.length > this.o.maxRays && s.shift(), e.rays.set(n.q, s));
			}
			let c = 0;
			for (let t of e.rays.values()) t.length >= 2 && c++;
			s += c, c > d && this.frames - e.lastSolve >= 2 && (d = c, u = n);
		}), u < 0 || d < this.o.minSpots) return {
			spots: s,
			fix: null
		};
		let f = this.prints[u];
		f.lastSolve = this.frames;
		let p = [];
		for (let [e, t] of f.rays) {
			if (t.length < 2) continue;
			let n = hn(t, this.o.minParallax);
			n && p.push({
				world: n,
				dir: f.dirs[e]
			});
		}
		if (p.length < this.o.minSpots) return {
			spots: s,
			fix: null
		};
		let m = this.frames;
		for (; p.length > 300;) p.splice((m = m * 48271 % 0x7fffffff) % p.length, 1);
		let h = _n(f.centre, p, { seed: this.frames }), g = h && h.inliers >= this.o.minSpots && h.inliers >= p.length * .4;
		return {
			spots: s,
			fix: g ? {
				yaw: h.yaw,
				t: h.t,
				inliers: h.inliers,
				errRad: h.errRad,
				spots: p.length,
				print: u
			} : null
		};
	}
};
function yn(e, t) {
	let n = Math.cos(e.yaw), r = Math.sin(e.yaw);
	return m(t, {
		R: [
			n,
			0,
			r,
			0,
			1,
			0,
			-r,
			0,
			n
		],
		t: e.t
	});
}
// ../../prototypes/visual-tracking/src/movers.ts
var bn = [
	"person",
	"car",
	"bus",
	"bicycle",
	"motorbike",
	"cat",
	"dog",
	"horse",
	"cow",
	"sheep",
	"bird",
	"train",
	"boat",
	"aeroplane"
];
function xn(e, t = bn) {
	let n = new Set(t.map((e) => e.toLowerCase()));
	return e.map((e) => n.has(e.toLowerCase()));
}
function Sn(e, t, n, r) {
	let i = new Uint8Array(t * n);
	for (let t = 0; t < i.length; t++) i[t] = +!!r[e[t]];
	return {
		w: t,
		h: n,
		data: i
	};
}
function Cn(e, t) {
	if (t <= 0) return e;
	let { w: n, h: r } = e, i = new Uint8Array(n * r);
	for (let a = 0; a < r; a++) for (let r = 0; r < n; r++) if (e.data[a * n + r]) for (let e = Math.max(0, r - t); e <= Math.min(n - 1, r + t); e++) i[a * n + e] = 1;
	let a = new Uint8Array(n * r);
	for (let e = 0; e < r; e++) for (let o = 0; o < n; o++) if (i[e * n + o]) for (let i = Math.max(0, e - t); i <= Math.min(r - 1, e + t); i++) a[i * n + o] = 1;
	return {
		w: n,
		h: r,
		data: a
	};
}
function wn(e, t, n, r, i) {
	if (!Number.isFinite(t) || !Number.isFinite(n)) return !1;
	let a = Math.min(e.w - 1, Math.max(0, Math.floor(t / r * e.w))), o = Math.min(e.h - 1, Math.max(0, Math.floor(n / i * e.h)));
	return e.data[o * e.w + a] === 1;
}
function Tn(e, t, n, r, i = 2) {
	let a = Cn(t, i), o = e.pts.length / 2, s = [];
	for (let t = 0; t < o; t++) wn(a, e.pts[2 * t], e.pts[2 * t + 1], n, r) || s.push(t);
	let c = new Float32Array(s.length * 2), l = new Uint32Array(s.length * 8);
	return s.forEach((t, n) => {
		c[2 * n] = e.pts[2 * t], c[2 * n + 1] = e.pts[2 * t + 1], l.set(e.desc.subarray(t * 8, (t + 1) * 8), n * 8);
	}), {
		...e,
		pts: c,
		desc: l,
		removed: o - s.length
	};
}
// ../../prototypes/visual-tracking/src/adaptive.ts
var En = [
	{
		id: "galaxy-a51",
		label: "Samsung Galaxy A51",
		width: 320,
		startLevel: 1,
		targetFps: 20,
		imuHz: 60,
		note: "Exynos 9611; в списке ARCore, но трекинг здесь без ARCore. Гипотеза: 320 px, уровень 1."
	},
	{
		id: "redmi-note-13-pro-4g",
		label: "Xiaomi Redmi Note 13 Pro 4G",
		width: 320,
		startLevel: 1,
		targetFps: 20,
		imuHz: 60,
		note: "Helio G99; нет ARCore (только Note 13 Pro+). Гипотеза: 320 px, уровень 1."
	},
	{
		id: "default",
		label: "Другое устройство",
		width: 320,
		startLevel: 0,
		targetFps: 20,
		imuHz: 60,
		note: "Начальные настройки; контроллер подстроит."
	},
	{
		id: "desktop",
		label: "Компьютер (отладка)",
		width: 480,
		startLevel: 0,
		targetFps: 30,
		imuHz: 60,
		note: "Без IMU."
	}
];
function Dn(e) {
	return En.find((t) => t.id === e) ?? En.find((e) => e.id === "default");
}
// ../../prototypes/marker-core/node_modules/js-aruco2/src/cv.js
var On = {};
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
}).call(On);
// ../../prototypes/marker-core/node_modules/js-aruco2/src/aruco.js
var kn = {};
(function() {
	var e = {}, t = On.CV;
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
}).call(kn);
// ../../prototypes/marker-core/src/detector.ts
var An = "ARUCO_MIP_36h12", jn = kn.AR;
function Mn(e) {
	return new jn.Dictionary(An).generateSVG(e);
}
// ../../prototypes/marker-core/src/frames.ts
var Nn = 6378137, Pn = .0066943799901413165, Fn = Math.PI / 180;
function In(e, t, n) {
	if (![
		e,
		t,
		n
	].every(Number.isFinite) || Math.abs(e) > 90) throw RangeError("invalid geodetic coordinates");
	let r = e * Fn, i = t * Fn, a = Math.sin(r), o = Math.cos(r), s = Nn / Math.sqrt(1 - Pn * a * a);
	return [
		(s + n) * o * Math.cos(i),
		(s + n) * o * Math.sin(i),
		(s * .9933056200098587 + n) * a
	];
}
function Ln(e, t, n, r) {
	let i = In(t, n, r), a = [
		e[0] - i[0],
		e[1] - i[1],
		e[2] - i[2]
	], o = t * Fn, s = n * Fn, c = Math.sin(o), l = Math.cos(o), u = Math.sin(s), d = Math.cos(s);
	return [
		-u * a[0] + d * a[1],
		-c * d * a[0] - c * u * a[1] + l * a[2],
		l * d * a[0] + l * u * a[1] + c * a[2]
	];
}
// ../../prototypes/visual-tracking/src/geo-align.ts
var $ = Math.PI / 180, Rn = (e) => Math.atan2(Math.sin(e), Math.cos(e));
function zn(e, t) {
	let n = Math.cos(e.yawRad), r = Math.sin(e.yawRad), i = t[0], a = -t[2];
	return [
		n * i - r * a + e.t[0],
		r * i + n * a + e.t[1],
		e.t[2] == null ? NaN : t[1] + e.t[2]
	];
}
function Bn(e, t) {
	let n = Math.cos(e.yawRad), r = Math.sin(e.yawRad), i = t[0] - e.t[0], a = t[1] - e.t[1], o = n * i + r * a, s = -r * i + n * a;
	return [
		o,
		e.t[2] == null ? 0 : t[2] - e.t[2],
		-s
	];
}
function Vn(e) {
	return Hn(e, [0, 1]);
}
function Hn(e, t) {
	let n = Math.cos(e.yawRad), r = Math.sin(e.yawRad);
	return [
		n * t[0] + r * t[1],
		0,
		-(-r * t[0] + n * t[1])
	];
}
function Un(e, t, n = [
	0,
	0,
	0
]) {
	let r = Math.hypot(t[0] - n[0], t[2] - n[2]);
	return Math.hypot(e.sigmaPosM, r * e.sigmaYawDeg * $);
}
function Wn(e, t = [], n = {}) {
	let r = n.minSpanM ?? 10, i = n.outlierSigma ?? 3;
	if (!e.length) return {
		ok: !1,
		reason: "too-few-fixes"
	};
	for (let t of e) if (![
		t.latDeg,
		t.lonDeg,
		t.accuracyM,
		...t.mapPos
	].every(Number.isFinite) || t.accuracyM <= 0 || Math.abs(t.latDeg) > 90) return {
		ok: !1,
		reason: "invalid-fix"
	};
	let a = e[0], o = a.altM ?? 0, s = {
		latDeg: a.latDeg,
		lonDeg: a.lonDeg,
		altM: o
	}, c = e.map((e) => ({
		e: Ln(In(e.latDeg, e.lonDeg, e.altM ?? o), a.latDeg, a.lonDeg, o),
		a: [e.mapPos[0], -e.mapPos[2]],
		w: 1 / (e.accuracyM * e.accuracyM),
		f: e
	})), l = t.filter((e) => Number.isFinite(e.headingDeg) && e.sigmaDeg > 0 && Math.hypot(e.forwardMap[0], e.forwardMap[2]) > .3).map((e) => {
		let t = Math.atan2(-e.forwardMap[2], e.forwardMap[0]);
		return {
			yaw: Rn(Math.atan2(Math.cos(e.headingDeg * $), Math.sin(e.headingDeg * $)) - t),
			w: 1 / (e.sigmaDeg * $) ** 2
		};
	}), u = c, d = null;
	for (let e = 0; e < 3; e++) {
		if (u.length < (l.length ? 1 : 3)) return {
			ok: !1,
			reason: "too-few-fixes"
		};
		if (d = Gn(u, l, r), !d) return {
			ok: !1,
			reason: "span-too-small"
		};
		if (e === 2) break;
		let t = u.filter((e) => Kn(d, e) <= i * Math.max(e.f.accuracyM, .001));
		if (t.length === u.length) break;
		u = t;
	}
	let f = d, p = u.filter((e) => e.f.altM != null && Number.isFinite(e.f.altM)), m = null, h = null;
	if (p.length) {
		let e = 0, t = 0;
		for (let n of p) {
			let r = n.f.altAccuracyM && n.f.altAccuracyM > 0 ? n.f.altAccuracyM : 2 * n.f.accuracyM, i = 1 / (r * r);
			e += i, t += i * (n.e[2] - n.f.mapPos[1]);
		}
		m = t / e, h = Math.sqrt(1 / e);
	}
	let g = Math.sqrt(u.reduce((e, t) => e + Kn(f, t) ** 2, 0) / u.length);
	return {
		ok: !0,
		alignment: {
			origin: s,
			yawRad: f.yaw,
			t: [
				f.t[0],
				f.t[1],
				m
			],
			sigmaYawDeg: f.sigmaYaw / $,
			sigmaPosM: f.sigmaPos,
			sigmaUpM: h,
			headingFrom: f.from,
			fixesUsed: u.length,
			fixesDropped: e.length - u.length,
			spanM: f.span,
			rmsM: g
		}
	};
}
function Gn(e, t, n) {
	let r = 0, i = 0, a = 0, o = 0, s = 0;
	for (let t of e) r += t.w, i += t.w * t.a[0], a += t.w * t.a[1], o += t.w * t.e[0], s += t.w * t.e[1];
	i /= r, a /= r, o /= r, s /= r;
	let c = 0, l = 0, u = 0, d = 0;
	for (let t of e) {
		let e = t.a[0] - i, n = t.a[1] - a, r = t.e[0] - o, f = t.e[1] - s;
		c += t.w * (e * r + n * f), l += t.w * (e * f - n * r), u += t.w * (e * e + n * n), d = Math.max(d, Math.hypot(e, n));
	}
	let f = e.length >= 3 && d >= n && u > 0, p = Math.atan2(l, c), m = f ? u : 0, h = 0, g = 0, _ = 0;
	for (let e of t) h += e.w, g += e.w * Math.sin(e.yaw), _ += e.w * Math.cos(e.yaw);
	if (!m && !h) return null;
	let v = Math.atan2(m * Math.sin(p) + g, m * Math.cos(p) + _), y = Math.sqrt(1 / (m + h)), b = Math.cos(v), x = Math.sin(v), S = [o - (b * i - x * a), s - (x * i + b * a)], C = m && h ? "gps+compass" : m ? "gps" : "compass";
	return {
		yaw: v,
		t: S,
		sigmaYaw: y,
		sigmaPos: Math.hypot(Math.sqrt(1 / r), Math.hypot(i, a) * y),
		span: d,
		from: C
	};
}
function Kn(e, t) {
	let n = Math.cos(e.yaw), r = Math.sin(e.yaw);
	return Math.hypot(n * t.a[0] - r * t.a[1] + e.t[0] - t.e[0], r * t.a[0] + n * t.a[1] + e.t[1] - t.e[1]);
}
// bundle/index.ts
var qn = "0.1.0";
export { Nt as ARRANGE_HINTS_SCHEMA, qn as AR_MAP_WEB_BUNDLE, M as ArMapSdkError, Rt as DEFAULT_SCAN_COVERAGE, En as DEVICE_PROFILES, rt as FREE, j as HandOcclusion, te as IDENTITY_POSE, ue as LOCAL_CONVENTION, f as LightEstimator, bn as MOVER_LABELS, ye as MarkerSpatialSession, We as MemoryStudioOutboxStore, it as OBSTACLE, at as OUTSIDE, vn as PrintRelocalizer, De as RenderPoseFilter, Oe as STUDIO_MAX_MANIFEST_BYTES, ke as STUDIO_MAX_MAP_BYTES, W as StudioError, Ge as StudioOutbox, e as WorldTrackingMonitor, Wn as alignMapToEnu, ge as anchorPoseFromSession, Pt as arrangePrompt, Mt as arrangeRoom, D as blobDepths, b as boxCorners, ft as buildNavGrid, ut as buildRoomGeometry, yn as camFromMapVia, ht as canStand, k as categoryToMask, ne as composePose, Cn as dilateMask, t as eighthWallWorldTracking, zn as enuFromMap, vt as findPath, F as finite, h as floorShadow, dt as floorSpot, E as foregroundClasses, Ve as frameStudioUpload, Lt as insideBox, re as invertPose, I as isRigid, _t as lineWalkable, ln as makePlacePrint, Bn as mapFromEnu, Mn as markerSvg, w as maskBlobs, xn as moverClasses, Sn as moverMask, Fe as newStudioCaptureId, ee as normalizeAngle, Vn as northInMap, O as occluderCard, wn as onMover, A as paintMask, Ft as parseArrangeHints, T as pickOccluders, un as placePrintBytes, Un as pointSigmaM, le as poseFromEngine, ce as poseToEngine, Dn as profileById, P as qMul, N as qRotate, V as quatExp, se as quatFromEngine, B as quatLog, oe as quatToEngine, xt as roomChanges, It as roomColliders, St as roomOccluderMesh, Wt as scanCoverage, Gt as scanHint, a as shBasis, g as shEvaluate, y as shFromSamples, s as shIrradiance, p as shToLeftHanded, Ie as sha256Hex, v as shadowSettings, we as slerp, nt as startVoTracking, Tn as stripMovers, He as studioErrorForStatus, Be as studioManifest, Ue as submitStudioCapture, ae as vecFromEngine, ie as vecToEngine, Se as voCameraPose, xe as voFrameSample, n as voWorldTracking, r as xrWorldTracking };

