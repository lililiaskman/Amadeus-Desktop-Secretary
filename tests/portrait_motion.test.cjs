const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");

const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(require.resolve("../render/web/portrait_motion.js"), "utf8"), context);

function portraitLoader() {
  const sources = {};
  const delays = new Map();
  const shown = [];
  class Texture {
    constructor(baseTexture) {
      this.baseTexture = baseTexture;
      this.width = this.height = 1254;
    }
    static async fromURL(url) {
      const source = sources[url] ??= new Texture({ url });
      await delays.get(url);
      source.valid = true;
      return source;
    }
    destroy(base) {
      assert.equal(base, true);
      this.baseTexture.destroyed = true;
      delete sources[this.baseTexture.url];
    }
  }
  const PIXI = {
    utils: { TextureCache: sources }, Texture, Point: class {}, Rectangle: class {},
    Sprite: class { anchor = { set() {}, copyFrom() {} }; },
  };
  const loader = { window: {}, performance, PIXI, console: { warn() {} } };
  vm.runInNewContext(readFileSync(require.resolve("../render/web/portrait_motion.js"), "utf8"), loader);
  const portrait = new loader.window.SecretaryPortrait({ stage: { children: [], addChildAt() {} }, renderer: {} });
  const show = (id, overrides = {}) => portrait.load(id + "/atlas", {
    frames: { animation: id + "/atlas" },
    greetingFrames: [id + "/still", id + "/raise", id + "/greet"],
    workFrames: [1, 2, 3, 4, 5].flatMap(i => [id + "/to" + i, id + "/work" + i]),
    speakFrames: [id + "/voice"],
    ...overrides,
  }, () => shown.push(id));
  return { portrait, sources, shown, delays, show };
}

test("switching preserves first poses and the previous role, releasing only older motion textures", async () => {
  const { portrait, sources, show } = portraitLoader();
  await show("a");
  const still = sources["a/still"];
  const old = sources["a/raise"];
  await show("b");
  const warm = sources["b/raise"];
  await show("c");
  assert.equal(old.baseTexture.destroyed, true);
  assert.equal(sources["a/still"], still);
  await show("b");
  assert.equal(portrait.expressions.fullGreet1.baseTexture, warm.baseTexture);
  await show("a");
  assert.equal(portrait.frames.idle.baseTexture, still.baseTexture);
  assert.notEqual(portrait.expressions.fullGreet1.baseTexture, old.baseTexture);
  assert.equal(sources["c/raise"], undefined);
});

test("an unfinished role cannot reclaim the stage or start later batches after a switch", async () => {
  const { portrait, delays, sources, show } = portraitLoader();
  const pending = Promise.withResolvers();
  delays.set("a/work1", pending.promise);
  const first = show("a");
  await new Promise(resolve => setImmediate(resolve));
  for (const prop of [-1, 0.3, 1]) {
    assert.equal(portrait.frameAt({ time: 0, activity: "working", prop }), "idle");
    assert.equal(portrait.frameAt({ time: 0, activity: "idle", prop }), "idle");
  }
  await show("b");
  await show("c");
  pending.resolve();
  await first;
  assert.equal(sources["a/work1"], undefined);
  assert.equal(sources["a/raise"], undefined);
  assert.equal(portrait.expressions.fullWork1.baseTexture.url, "c/work1");
});

test("returning during an evicted upload reuses the pending texture without destroying it", async () => {
  const { portrait, delays, show } = portraitLoader();
  const pending = Promise.withResolvers();
  delays.set("a/voice", pending.promise);
  const first = show("a");
  await new Promise(resolve => setImmediate(resolve));
  await show("b");
  await show("c");
  const back = show("a");
  await new Promise(resolve => setImmediate(resolve));
  pending.resolve();
  await Promise.all([first, back]);
  const voice = portrait.expressions.fullSpeaking.baseTexture;
  assert.equal(voice.url, "a/voice");
  assert.ok(!voice.destroyed);
});

test("a failed atlas still allows HD actions, then a new selection can load the atlas", async () => {
  const { portrait, delays, show, shown } = portraitLoader();
  await show("a");
  delays.set("b/atlas", Promise.reject(new Error("missing atlas")));
  await show("b");
  assert.deepEqual(shown, ["a", "b"]);
  assert.equal(portrait.actor.texture.baseTexture.url, "b/still");
  assert.equal(portrait.frames.working, undefined);
  assert.equal(portrait.hasWorkTrack, true);
  delays.delete("b/atlas");
  await show("b");
  assert.equal(portrait.frames.working.baseTexture.url, "b/atlas");
});

test("a failed replacement leaves the current role able to finish preparing its actions", async () => {
  const { portrait, delays, show, shown } = portraitLoader();
  const pending = Promise.withResolvers();
  delays.set("a/voice", pending.promise);
  const first = show("a");
  await new Promise(resolve => setImmediate(resolve));
  delays.set("b/atlas", Promise.reject(new Error("missing atlas")));
  delays.set("b/still", Promise.reject(new Error("missing cover")));
  await show("b");
  pending.resolve();
  await first;
  assert.deepEqual(shown, ["a"]);
  assert.equal(portrait.expressions.fullGreet1.baseTexture.url, "a/raise");
  assert.equal(portrait.dialogFrame("idle", true), "fullSpeaking");
});

test("a slow cover never replaces a newer selection or the original character", async () => {
  const { portrait, delays, show, shown } = portraitLoader();
  const slow = Promise.withResolvers();
  delays.set("a/still", slow.promise);
  const first = show("a");
  await show("b");
  await portrait.load("", {}, () => {});
  slow.resolve();
  await first;
  assert.deepEqual(shown, ["b"]);
  assert.equal(portrait.visible, false);
});

test("a gesture displays its entire existing drawing", () => {
  const idle = { defaultAnchor: "idle anchor" };
  const raisedHand = { defaultAnchor: "greeting anchor" };
  const positions = [];
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    actor: { anchor: { copyFrom: value => positions.push(value) } },
    frames: { idle },
    expressions: { greet3: raisedHand },
    hasAtlas: true,
  });

  portrait.present("idle");
  assert.equal(portrait.actor.texture, idle);
  portrait.present("greet3");
  assert.equal(portrait.actor.texture, raisedHand);
  assert.deepEqual(positions, [idle.defaultAnchor, raisedHand.defaultAnchor]);
});

test("clicking a ribbon while work is loading prepares the entire reach and return for both interaction and idle", async () => {
  const { portrait, delays, show } = portraitLoader();
  const work = Promise.withResolvers();
  const last = Promise.withResolvers();
  delays.set("a/work1", work.promise);
  delays.set("a/ribbon", last.promise);
  const loading = show("a", { ribbonFrames: ["a/raise", "a/ear", "a/ribbon"] });
  await new Promise(resolve => setImmediate(resolve));
  const preparing = portrait.prepareReaction("head");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(portrait.expressions.fullRibbon1, undefined);
  last.resolve();
  await preparing;
  assert.equal(portrait.hasWorkTrack, false);
  const sequence = portrait.sequence("head");
  const order = Array.from(sequence, ([name]) => portrait.expressions[name].baseTexture.url);
  assert.deepEqual(order, ["a/raise", "a/ear", "a/ribbon", "a/ear", "a/raise"]);
  portrait.idleIndex = portrait.idle.indexOf("head");
  assert.equal(portrait.idleFrame(portrait.nextIdle, "idle"), "fullRibbon1");
  work.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(portrait.hasGreetingTrack, false);
  portrait.reactionPlayback = { sequence, started: 0, index: 0 };
  const draw = time => portrait.frameAt({ time, activity: "idle", reaction: { zone: "head" } });
  assert.equal(draw(0), "fullRibbon1");
  assert.equal(draw(100), "fullRibbon2");
  assert.equal(portrait.raisingGesture, true);
  assert.equal(draw(200), "fullRibbon3");
  assert.equal(portrait.raisingGesture, false);
  assert.equal(draw(1200), "fullRibbon2");
  assert.equal(draw(1300), "fullRibbon1");
  assert.equal(draw(1400), "idle");
  await loading;
  assert.equal(portrait.expressions.fullGreet1.baseTexture, portrait.expressions.fullRibbon1.baseTexture);
  await show("b");
  assert.notEqual(portrait.sequence("head"), sequence);
  assert.equal(portrait.expressions.fullRibbon1, undefined);
});

test("all six interactions stay on complete HD drawings, including the star and its return", async () => {
  const { portrait, show } = portraitLoader();
  for (const motif of ["moon", "petals", "stars", "tide", "slate"]) {
    await show(motif, {
      motif, frames: {}, blinkFrames: ["blink"],
      listenFrames: Array.from({length: 6}, (_, i) => "listen" + i),
      starFrames: motif === "stars" ? ["stars/raise", "shine", "wink"] : undefined,
    });
    await portrait.prepareReaction("hand");
    for (const zone of ["hand", "head", "shoulder", "glance", "notes", "greeting"]) {
      const sequence = portrait.sequence(zone);
      assert.ok(sequence.length >= 3, motif + zone);
      for (const [name] of sequence) {
        portrait.present(name);
        assert.notEqual(portrait.actor.texture, portrait.frames.idle, motif + zone + name);
        assert.equal(portrait.actor.texture.width, 1254);
      }
    }
    if (motif === "stars") {
      const paths = Array.from(portrait.sequence("hand"), ([name]) => portrait.expressions[name].baseTexture.url);
      assert.deepEqual(paths, ["stars/raise", "shine", "wink", "shine", "stars/raise"]);
      assert.equal(portrait.sequence("greeting")[1][0], "fullGreet2");
    }
  }
});

test("an interrupted frame schedule keeps the current action on time and accepts the next action", () => {
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    app: { screen: { width: 1920, height: 1080 } },
    actor: { visible: true, texture: { width: 600 }, scale: { set() {} }, position: { set() {} } },
    bounds: {},
    frames: { idle: { width: 600, height: 800 } },
    expressions: {},
    hasAtlas: true,
    interactions: {},
    tempo: 1,
    sequence: name => [[`${name}:start`, 100], [`${name}:main`, 800]],
    present(name) { this.displayed = name; },
  });
  const greeting = { zone: "greeting" };
  const notes = { zone: "notes" };
  const tick = (time, reaction, activity = "idle") => {
    portrait.tick({ time, reaction, activity, pose: "idle", prop: -1, targetX: .5 });
    return portrait.displayed;
  };

  assert.equal(tick(0, greeting), "greeting:start");
  assert.equal(tick(400, greeting), "greeting:main");
  assert.equal(tick(600, greeting, "dialog"), "greeting:main");
  assert.equal(tick(901, greeting, "dialog"), "idle");
  assert.equal(tick(910, notes), "notes:start");
});

test("a complete greeting track takes priority over the old role gesture alias", () => {
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    app: { screen: { width: 1280, height: 720 } },
    actor: { visible: true, texture: { width: 1254 }, scale: { set() {} }, position: { set() {} } },
    bounds: {},
    frames: { idle: { width: 512, height: 512 } },
    expressions: { fullGreet0: {}, fullGreet10: {} },
    gestures: { greeting: [["fullGreet1", 30], ["fullGreet2", 30], ["fullGreet3", 30]] },
    hasAtlas: true,
    interactions: { greeting: "hand" },
    tempo: 1.2,
    present(name) { this.displayed = name; },
  });
  const reaction = { zone: "greeting" };
  portrait.tick({ time: 0, reaction, activity: "idle", pose: "idle", prop: -1, targetX: .5 });
  assert.equal(portrait.displayed, "fullGreet1");
  assert.equal(portrait.raisingGesture, true);
  portrait.tick({ time: 185, reaction, activity: "idle", pose: "idle", prop: -1, targetX: .5 });
  assert.equal(portrait.displayed, "fullGreet2");
  assert.equal(portrait.raisingGesture, false);
  portrait.tick({ time: 215, reaction, activity: "idle", pose: "idle", prop: -1, targetX: .5 });
  assert.equal(portrait.displayed, "fullGreet3");

  const again = { zone: "greeting" };
  const draw = time => portrait.tick({ time, reaction: again, activity: "idle", pose: "idle", prop: -1, targetX: .5 });
  draw(1000);
  draw(1040);
  assert.equal(portrait.displayed, "fullGreet2");
  draw(1065);
  assert.equal(portrait.displayed, "fullGreet3");
});

test("a dialogue uses matching open and closed drawings for the current emotion", () => {
  const requested = [];
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    expressions: { fullSpeaking: {} },
    dialogFrames: { happy: ["happy-closed.png", "happy-open.png"], shy: ["shy-closed.png", "shy-open.png"] },
    requestedMoods: new Set(),
    loadFullFrames(urls, names) {
      requested.push(urls);
      names.forEach((name, index) => { this.expressions[name] = urls[index]; });
    },
  });
  const tick = (pose, mouth) => portrait.frameAt({ activity: "dialog", pose, mouth, speaking: true });
  assert.equal(tick("happy", .8), "happyOpen");
  assert.equal(tick("happy", 0), "happyClosed");
  assert.equal(tick("shy", 0), "shyClosed");
  assert.equal(tick("shy", .5), "shyOpen");
  assert.equal(tick("happy", .5), "happyOpen");
  assert.equal(tick("idle", .5), "fullSpeaking");
  assert.deepEqual(requested, [portrait.dialogFrames.happy, portrait.dialogFrames.shy]);
});

test("a pending expression keeps the neutral camera, and blinking uses the full drawing", () => {
  const blink = { defaultAnchor: "neutral" };
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    actor: { anchor: { copyFrom() {} } },
    frames: { idle: {} },
    expressions: { fullSpeaking: {}, blink: {}, fullBlink: blink },
    dialogFrames: { happy: ["closed", "open"] },
    requestedMoods: new Set(),
    loadFullFrames() {},
    hasAtlas: true,
  });
  assert.equal(portrait.dialogFrame("happy", true), "fullSpeaking");
  assert.equal(portrait.dialogFrame("happy", false), "idle");
  portrait.present("blink");
  assert.equal(portrait.actor.texture, blink);
});

test("moods without dedicated drawings never cut between atlas and HD while speaking", () => {
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    expressions: { fullSpeaking: {}, attentive: {}, seriousSpeaking: {}, smileSpeaking: {} },
    dialogFrames: {},
  });
  for (const pose of ["gentle", "comfort", "curious", "surprised", "concerned"]) {
    assert.equal(portrait.dialogFrame(pose, true), "fullSpeaking");
    assert.equal(portrait.dialogFrame(pose, false), "idle");
  }
  delete portrait.expressions.fullSpeaking;
  assert.equal(portrait.dialogFrame("gentle", true), "smileSpeaking");
  assert.equal(portrait.dialogFrame("comfort", false), "concerned");
});

test("listening carries into thought and releases through intermediate cels until actual speech", () => {
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    app: { screen: { width: 1280, height: 720 } },
    actor: { visible: true, texture: { width: 1254 }, scale: { set() {} }, position: { set() {} } },
    frames: { idle: { width: 1254, height: 1254 } },
    expressions: { fullListen6: {}, fullSpeaking: {} },
    bounds: {}, hasAtlas: true, tempo: 1,
    present(name) { this.frameName = name; },
  });
  const step = (time, activity, speaking = false, reduced = false) => {
    portrait.tick({ time, activity, speaking, reduced, mouth: speaking ? .7 : 0, targetX: .8, prop: -1, pose: "idle" });
    return portrait.frameName;
  };
  for (let i = 0; i < 4; i++) assert.equal(step(i * 34, "listening"), "fullListen" + (i + 1));
  assert.equal(step(136, "thinking"), "fullListen5");
  assert.equal(step(170, "thinking"), "fullListen6");
  assert.equal(step(5000, "thinking"), "fullListen6");
  assert.equal(step(5040, "dialog"), "fullListen5");
  assert.equal(step(5074, "dialog"), "fullListen4");
  assert.equal(step(5108, "dialog", true), "fullSpeaking");
  assert.equal(step(5142, "dialog"), "idle");
  assert.equal(step(5200, "thinking", false, true), "fullListen6");
  assert.equal(step(5216, "idle", false, true), "idle");
});

test("work opens the book, holds it between turns, and restores the pose on exit", () => {
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    app: { screen: { width: 1280, height: 720 } },
    actor: { visible: true, texture: { width: 1254 }, scale: { set() {} }, position: { set() {} } },
    frames: { idle: { width: 512, height: 512 } },
    expressions: { fullWork5: {}, fullWorkSpeaking: {} },
    bounds: {},
    hasAtlas: true,
    tempo: 1,
    present(name) { this.frameName = name; },
  });
  const tick = (time, activity, mouth = 0) => {
    portrait.tick({ time, activity, mouth, speaking: mouth > 0, targetX: .84, prop: -1, pose: "idle" });
    return portrait.frameName;
  };
  const entering = ["fullWorkTo1", "fullWork1", "fullWorkTo2", "fullWork2", "fullWorkTo3", "fullWork3", "fullWorkTo4"];
  for (const [i, name] of entering.entries()) assert.equal(tick(i * 1000 / 60, "working"), name);
  assert.equal(tick(120, "working"), "fullWork4");
  assert.equal(tick(3799, "working"), "fullWork4");
  assert.equal(tick(3800, "working"), "fullWorkTo5");
  assert.equal(tick(3817, "working"), "fullWork5");
  assert.equal(tick(4078, "working"), "fullWorkTo5");
  assert.ok(portrait.bounds.x + portrait.bounds.width <= portrait.app.screen.width);
  assert.equal(tick(4096, "working"), "fullWork4");
  assert.equal(tick(4099, "working", .5), "fullWorkSpeaking");
  for (const [i, name] of entering.reverse().entries()) {
    assert.equal(tick(4100 + i * 17, i === 0 ? "leaving-work" : "idle"), name);
  }
  assert.equal(tick(4340, "idle"), "idle");
  assert.equal(tick(4510, "dialog", .5), "speaking");
  portrait.expressions.fullSpeaking = {};
  assert.equal(tick(4520, "dialog", .5), "fullSpeaking");
  assert.equal(tick(4530, "dialog", 0), "idle");
});

test("conversation uses full listening poses and keeps the focused face until the reply", () => {
  const portrait = Object.assign(Object.create(context.window.SecretaryPortrait.prototype), {
    expressions: { fullListen6: {} },
    tempo: 1,
    nextIdle: 0,
    listenIndex: 0,
  });
  const tick = (time, activity, mouth = 0, reduced = false) =>
    portrait.frameAt({ time, activity, mouth, prop: -1, pose: "idle", reduced });

  for (let i = 0; i < 6; i++) assert.equal(tick(i * 34, "listening"), `fullListen${i + 1}`);
  for (let i = 0; i < 5; i++) assert.equal(tick(850 + i * 34, "listening"), `fullListen${5 - i}`);
  assert.equal(tick(1022, "listening"), "idle");
  assert.equal(tick(3000, "listening"), "blink");
  assert.equal(tick(3110, "listening"), "idle");
  for (let i = 0; i < 4; i++) assert.equal(tick(5000 + i * 34, "listening"), `fullListen${i + 1}`);
  for (let i = 0; i < 3; i++) assert.equal(tick(5320 + i * 34, "listening"), `fullListen${3 - i}`);
  assert.equal(tick(5430, "listening"), "idle");
  for (let i = 0; i < 6; i++) assert.equal(tick(5600 + i * 34, "thinking"), `fullListen${i + 1}`);
  assert.equal(tick(12000, "thinking"), "fullListen6");
  assert.equal(tick(12010, "dialog", .6), "speaking");
  assert.equal(tick(1800, "thinking", 0, true), "fullListen6");
});
