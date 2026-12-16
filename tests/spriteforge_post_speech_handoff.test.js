"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const rendererPath = process.argv[2];
const source = fs.readFileSync(rendererPath, "utf8");
const start = source.indexOf("class SpriteForgeRuntime {");
const end = source.indexOf("\n  // Character rendering adapters", start);
assert.ok(start >= 0 && end > start, "SpriteForgeRuntime source must be extractable");
vm.runInThisContext(
  `${source.slice(start, end)}\nglobalThis.SpriteForgeRuntime = SpriteForgeRuntime;`,
  { filename: rendererPath },
);

function buildRuntime(holdSec = 0.01) {
  const calls = [];
  const sprite = {
    clearSpeculativeFrameLoads() {},
    clearHold() { calls.push("clearHold"); },
    holdClosedFrame() { calls.push("holdClosedFrame"); },
    holdFrame(which) { calls.push(["holdFrame", which]); },
    setEmotion(label, options) { calls.push(["emotion", label, options?.restart === true]); },
    setSpeaking(value) { calls.push(["speaking", value]); },
    retainMouthConfigs(labels) { calls.push(["mouth", labels]); },
  };
  const runtime = new globalThis.SpriteForgeRuntime(sprite);
  runtime.graph = {
    nodes: [
      { id: "idle", label: "idle" },
      { id: "speaking", label: "speaking_short" },
      { id: "thinking", label: "thinking" },
    ],
    edges: [],
  };
  runtime.nodesById = Object.fromEntries(runtime.graph.nodes.map((node) => [node.id, node]));
  runtime.labelToIds = { idle: ["idle"], speaking_short: ["speaking"], thinking: ["thinking"] };
  runtime.rootNodeId = "idle";
  runtime.currentNodeId = "speaking";
  runtime.speechActive = true;
  runtime.cfg = {
    speakingReleaseLabels: ["speaking_short"],
    nonEmotionSpeakingLabels: ["speaking_short"],
    postSpeechHoldSec: holdSec,
  };
  return { runtime, calls };
}

async function wait(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  {
    const { runtime, calls } = buildRuntime();
    runtime.release({ presentation_handoff: "after_speech" });
    const firstHoldTimer = runtime.postSpeechTimer;
    assert.equal(runtime.currentNodeId, "speaking");
    assert.equal(runtime.postSpeechHoldActive, true);
    assert.ok(calls.includes("holdClosedFrame"));
    runtime.setSpeaking(false);
    assert.equal(runtime.postSpeechTimer, firstHoldTimer, "duplicate false must not extend the hold");
    await wait(30);
    assert.equal(runtime.currentNodeId, "idle");
  }

  {
    const { runtime, calls } = buildRuntime();
    runtime.release({ presentation_handoff: "immediate" });
    assert.equal(runtime.currentNodeId, "idle");
    assert.equal(runtime.postSpeechHoldActive, false);
    assert.equal(calls.includes("holdClosedFrame"), false);
  }

  {
    const { runtime } = buildRuntime();
    runtime.trigger("thinking", { presentation_handoff: "after_speech" });
    assert.equal(runtime.currentNodeId, "speaking");
    assert.equal(runtime.deferredPresentationIntent, "thinking");
    await wait(30);
    assert.equal(runtime.currentNodeId, "thinking");
    assert.equal(runtime.deferredPresentationIntent, null);
  }

  {
    const { runtime } = buildRuntime();
    runtime.speechActive = false;
    runtime.currentNodeId = "thinking";
    runtime.release({ presentation_handoff: "after_speech" });
    assert.equal(runtime.currentNodeId, "idle", "a claim with no speech hold releases immediately");
  }

  {
    const { runtime } = buildRuntime();
    runtime.trigger("thinking", { presentation_handoff: "after_speech" });
    assert.equal(runtime.deferredPresentationIntent, "thinking");
    runtime.release({ presentation_handoff: "after_speech" });
    assert.equal(runtime.deferredPresentationIntent, null);
    await wait(30);
    assert.equal(runtime.currentNodeId, "idle", "a later empty claim set cancels a stale handoff");
  }

  {
    const { runtime, calls } = buildRuntime();
    const payload = { graph: runtime.graph, rootNodeId: "idle", config: runtime.cfg };
    runtime.loadGraph({ ...payload, packId: "first", mouthLabels: ["speaking_short"] });
    runtime.trigger("speaking_short");
    runtime.release({ presentation_handoff: "after_speech" });
    assert.equal(runtime.postSpeechHoldActive, true);

    runtime.loadGraph({ ...payload, packId: "second", mouthLabels: [] });
    assert.equal(runtime.currentNodeId, "idle");
    assert.equal(runtime.postSpeechHoldActive, false);
    assert.deepEqual(calls.filter(call => Array.isArray(call) && call[0] === "mouth").at(-1), ["mouth", []]);
    assert.deepEqual(calls.filter(call => Array.isArray(call) && call[0] === "emotion").at(-1), ["emotion", "idle", true]);
    await wait(30);
    assert.equal(runtime.currentNodeId, "idle");
  }

  {
    const { runtime } = buildRuntime();
    runtime._nextAutoNode = () => "idle";
    runtime.graph.edges = [
      { from: "speaking", to: "idle", prob: 1 },
      { from: "idle", to: "thinking", prob: 1 },
      { from: "idle", to: "speaking", prob: 1 },
    ];
    runtime.trigger("thinking");
    assert.equal(runtime.currentNodeId, "idle");
    runtime.onCycleComplete("idle");
    assert.equal(runtime.currentNodeId, "thinking", "a transition must preserve the selected action");
  }

  {
    const { runtime } = buildRuntime();
    runtime.loadGraph({
      graph: {
        nodes: [
          { id: "idle", label: "idle" },
          { id: "smile", label: "smile" },
          { id: "smile-speaking", label: "smile_speaking" },
        ],
        edges: [
          { from: "idle", to: "smile", prob: 0 },
          { from: "idle", to: "smile-speaking", prob: 0 },
          { from: "smile", to: "idle", prob: 1 },
        ],
      },
      rootNodeId: "idle",
      config: {
        emotionIntentByLabel: { smile: "smile", trans_smile: "smile", smile_speaking: "smile" },
        emotionEntryByIntent: { smile: "trans_smile" },
        speakingReleaseLabels: ["trans_smile", "smile_speaking"],
        postSpeechEmotionLabelByIntent: { smile: "smile" },
        postSpeechHoldSec: 0.01,
      },
    });
    runtime.speechActive = false;
    runtime.trigger("smile");
    assert.equal(runtime.currentNodeId, "smile");
    runtime.setSpeaking(true);
    assert.equal(runtime.currentNodeId, "smile-speaking", "speech must use the installed mouth-sync performance");
    runtime.setSpeaking(false);
    await wait(30);
    assert.equal(runtime.currentNodeId, "smile", "the expression returns when speech finishes");
    runtime.release();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
