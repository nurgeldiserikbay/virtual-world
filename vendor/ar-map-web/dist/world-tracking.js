// src/world-tracking.ts
function e(e) {
	return e ? e.emulatedPosition ? "limited" : "tracking" : "lost";
}
function t(e) {
	return e === "NORMAL" ? "tracking" : e === "LIMITED" ? "limited" : "lost";
}
function n(e) {
	return e === "initializing" ? "none" : e;
}
var r = {
	initializing: 0,
	lost: 0,
	limited: 1,
	tracking: 2
}, i = class {
	o;
	shown = "initializing";
	shownSince;
	raw = "initializing";
	rawSince;
	everTracked = !1;
	lastSampleMs = null;
	constructor(e, t = {}) {
		let n = t.maxSampleAgeMs ?? 1e400;
		if (!(n > 0)) throw RangeError("maxSampleAgeMs must be positive");
		this.o = {
			downgradeMs: 400,
			upgradeMs: 150,
			...t,
			maxSampleAgeMs: n
		}, this.shownSince = this.rawSince = e;
	}
	update(e, t) {
		if (!Number.isFinite(e) || this.o.maxSampleAgeMs !== 1e400 && this.lastSampleMs !== null && e <= this.lastSampleMs) return;
		this.expire(e), this.lastSampleMs = e;
		let n = t === "tracking" ? "tracking" : t === "limited" ? "limited" : this.everTracked ? "lost" : "initializing";
		n !== this.raw && (this.raw = n, this.rawSince = e), this.settle(e);
	}
	state(e) {
		return this.expire(e) || this.settle(e), this.shown;
	}
	sinceMs(e) {
		return this.expire(e) || this.settle(e), Math.max(0, e - this.shownSince);
	}
	reset(e) {
		this.shown = this.raw = "initializing", this.shownSince = this.rawSince = e, this.everTracked = !1, this.lastSampleMs = null;
	}
	expire(e) {
		if (this.lastSampleMs === null || this.o.maxSampleAgeMs === 1e400 || !Number.isFinite(e)) return !1;
		let t = this.lastSampleMs + this.o.maxSampleAgeMs;
		if (e < t) return !1;
		let n = this.everTracked ? "lost" : "initializing";
		return this.raw !== n && (this.raw = n, this.rawSince = t), this.shown !== n && (this.shown = n, this.shownSince = t), !0;
	}
	settle(e) {
		if (this.raw === this.shown) return;
		let t = r[this.raw] > r[this.shown] ? this.o.upgradeMs : this.o.downgradeMs;
		e - this.rawSince < t || (this.shown = this.raw, this.shownSince = this.rawSince + t, (this.shown === "tracking" || this.shown === "limited") && (this.everTracked = !0));
	}
};
export { i as WorldTrackingMonitor, t as eighthWallWorldTracking, n as voWorldTracking, e as xrWorldTracking };

