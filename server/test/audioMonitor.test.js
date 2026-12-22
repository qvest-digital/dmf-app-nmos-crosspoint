const test = require("node:test");
const assert = require("node:assert/strict");
const dns = require("node:dns");
const Module = require("node:module");

// CI installs with --ignore-scripts, so the native Opus binding is missing.
// The offer does not depend on it.
const load = Module._load;
Module._load = function (request, ...rest) {
    if (request === "@discordjs/opus") {
        return { OpusEncoder: class { encode() { return Buffer.alloc(0); } } };
    }
    return load.call(this, request, ...rest);
};

const { AudioMonitorService } = require("../dist/lib/audioMonitor.js");
const { ProbeGateway } = require("../dist/lib/probeGateway.js");

const SDP = [
    "v=0", "o=- 1 1 IN IP4 192.0.2.1", "s=tone", "t=0 0",
    "m=audio 5004 RTP/AVP 97", "c=IN IP4 239.1.1.1/32",
    "a=rtpmap:97 L24/48000/2", "a=ptime:1", "",
].join("\r\n");

// werift asks a public STUN server unless told not to. On a media network
// without internet access, or with one interface that has none, the listener
// then waits seconds for a server that never answers.
test("the monitor's offer is complete without asking a STUN server", async (t) => {
    const lookups = [];
    const refuse = (host) => { lookups.push(host); return new Error("no DNS in this test"); };
    t.mock.method(dns, "lookup", (host, ...args) => { args.at(-1)(refuse(host)); });
    t.mock.method(dns.promises, "lookup", async (host) => { throw refuse(host); });

    // A connected probe delivers the packets, so no multicast join is needed.
    ProbeGateway.instance = {
        hasProbe: () => true,
        join: () => ({ probeName: "test", close() {} }),
    };
    const monitor = new AudioMonitorService();
    t.after(async () => {
        await monitor.unsubscribe("listener");
        ProbeGateway.instance = null;
    });

    const res = await monitor.subscribe({ senderId: "sender", listenerId: "listener", sdp: SDP });

    assert.equal(res.ok, true, res.error);
    assert.match(res.offer.sdp, /a=candidate:.* typ host/);
    assert.match(res.offer.sdp, /a=end-of-candidates/);
    assert.doesNotMatch(res.offer.sdp, /typ srflx/);
    assert.deepEqual(lookups.filter((host) => /stun/.test(host)), []);
});
