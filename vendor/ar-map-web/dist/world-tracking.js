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
	constructor(e, t = {}) {
		this.o = {
			downgradeMs: 400,
			upgradeMs: 150,
			...t
		}, this.shownSince = this.rawSince = e;
	}
	update(e, t) {
		if (!Number.isFinite(e)) return;
		let n = t === "tracking" ? "tracking" : t === "limited" ? "limited" : this.everTracked ? "lost" : "initializing";
		n !== this.raw && (this.raw = n, this.rawSince = e), this.settle(e);
	}
	state(e) {
		return this.settle(e), this.shown;
	}
	sinceMs(e) {
		return this.settle(e), Math.max(0, e - this.shownSince);
	}
	reset(e) {
		this.shown = this.raw = "initializing", this.shownSince = this.rawSince = e, this.everTracked = !1;
	}
	settle(e) {
		if (this.raw === this.shown) return;
		let t = r[this.raw] > r[this.shown] ? this.o.upgradeMs : this.o.downgradeMs;
		e - this.rawSince < t || (this.shown = this.raw, this.shownSince = this.rawSince + t, (this.shown === "tracking" || this.shown === "limited") && (this.everTracked = !0));
	}
};
export { i as WorldTrackingMonitor, t as eighthWallWorldTracking, n as voWorldTracking, e as xrWorldTracking };

