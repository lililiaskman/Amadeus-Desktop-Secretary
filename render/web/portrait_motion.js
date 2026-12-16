/* Desktop portraits play complete drawings from individual images and atlases. */
(function () {
  "use strict";

  const PRIMARY = ["idle", "speaking", "prepare", "gesture", "settle", "working"];
  const EXPRESSIONS = ["blink", "attentive", "concerned", "surprised", "prepareOther", "gestureOther"];
  const WORK = ["openBook", "turnPage", "reviewPage", "smile", "smileSpeaking", "seriousSpeaking"];
  const GREETING_FRAMES = Array.from({ length: 6 }, (_, index) => `greet${index}`);
  const FULL_WORK_FRAMES = Array.from({ length: 5 }, (_, index) =>
    [`fullWorkTo${index + 1}`, `fullWork${index + 1}`]).flat();
  const FULL_LISTEN_FRAMES = Array.from({ length: 6 }, (_, index) => `fullListen${index + 1}`);
  const GESTURE_FRAMES = Array.from({ length: 6 }, (_, index) => `act${index}`);
  const PAGE_FRAMES = Array.from({ length: 6 }, (_, index) => `page${index}`);
  const FRAMING = 0.94;
  const MOVE_FRAME_MS = 1000 / 60;

  // Durations are holds for the individual drawings, in milliseconds.
  const clips = {
    greeting: [["prepare", 110], ["gesture", 680], ["settle", 180]],
    hand: [["prepareOther", 150], ["gestureOther", 900], ["prepareOther", 120]],
    head: [["attentive", 110], ["prepareOther", 150], ["gestureOther", 700], ["prepareOther", 135]],
    notes: [["openBook", 180], ["working", 330], ["turnPage", 460], ["reviewPage", 440], ["openBook", 160]],
    shoulder: [["prepare", 170], ["gesture", 410], ["settle", 245]],
    glance: [["attentive", 150], ["surprised", 360], ["blink", 90]],
    blink: [["blink", 100]],
  };

  const idleClips = {
    moon: ["blink", "listen", "head", "blink", "notes", "acknowledge", "greeting"],
    petals: ["blink", "listen", "shoulder", "acknowledge", "blink", "notes", "greeting"],
    stars: ["blink", "listen", "hand", "greeting", "blink", "acknowledge", "notes"],
    tide: ["blink", "listen", "notes", "blink", "hand", "greeting", "acknowledge"],
    slate: ["blink", "listen", "hand", "notes", "acknowledge", "blink", "greeting"],
  };

  const interactionClips = {
    moon: { hand: "notes" },
    petals: { head: "glance", hand: "notes", shoulder: "hand" },
    stars: { greeting: "hand", head: "glance", hand: "greeting" },
    tide: { hand: "notes" },
    slate: { head: "glance" },
  };

  function animatedGesture(frames, peak, hold) {
    return [
      ...frames.slice(0, 4).map(frame => [frame, MOVE_FRAME_MS]),
      [peak, hold],
      [frames[3], MOVE_FRAME_MS],
      ...frames.slice(4).map(frame => [frame, MOVE_FRAME_MS]),
      [frames[0], MOVE_FRAME_MS],
    ];
  }

  const animatedClips = {
    greeting: animatedGesture(GREETING_FRAMES, "gesture", 540),
    shoulder: animatedGesture(GREETING_FRAMES, "gesture", 335),
    hand: animatedGesture(GESTURE_FRAMES, "gestureOther", 750),
    head: [["attentive", 60], ...animatedGesture(GESTURE_FRAMES, "gestureOther", 640)],
  };
  function fullGestureClip(names, peakHold, beforePeak = MOVE_FRAME_MS, afterPeak = MOVE_FRAME_MS) {
    const moving = names.slice(0, -1);
    return [
      ...moving.map((frame, i) => [frame, i === moving.length - 1 ? beforePeak : MOVE_FRAME_MS]),
      [names.at(-1), peakHold],
      ...moving.reverse().map((frame, i) => [frame, i === 0 ? afterPeak : MOVE_FRAME_MS]),
    ];
  }
  const movingFrames = frames => frames.map(frame => [frame, MOVE_FRAME_MS]);
  const workEnter = movingFrames(FULL_WORK_FRAMES.slice(0, FULL_WORK_FRAMES.indexOf("fullWork4")));
  const workExit = [...workEnter].reverse();
  const workDetail = [["fullWorkTo5", MOVE_FRAME_MS], ["fullWork5", 260], ["fullWorkTo5", MOVE_FRAME_MS], ["fullWork4", 220]];
  const workReaction = [...workEnter, ["fullWork4", 460], ...workDetail, ...workExit];
  const listenEnter = movingFrames(FULL_LISTEN_FRAMES.slice(0, -1));
  const listeningPose = FULL_LISTEN_FRAMES.at(-1);
  const listenExit = [...listenEnter].reverse();
  const listen = [...listenEnter, [listeningPose, 680], ...listenExit];
  const listenFocus = [...listenEnter, [listeningPose, Infinity]];
  const acknowledge = [...listenEnter.slice(0, 3), ["fullListen4", 210], ...listenExit.slice(-3)];
  const glance = [...clips.blink, ...listenEnter, [listeningPose, 380], ...listenExit, ...clips.blink];
  const conversation = [listen, clips.blink, acknowledge, clips.blink];

  function sequentialFrame(playback, time) {
    const step = playback.sequence[playback.index];
    if (step) {
      const end = playback.started + step[1];
      // A 60 Hz tick can arrive just before its ideal deadline. Snap movement
      // to the nearest refresh without shortening intentional pose holds.
      const tolerance = step[1] === MOVE_FRAME_MS ? MOVE_FRAME_MS / 2 : 0;
      if (time >= end - tolerance) {
        const next = playback.sequence[++playback.index];
        // Keep sub-frame timing between equally spaced cels. A stalled renderer
        // still reveals each cel, and a held pose keeps its full duration.
        playback.started = next?.[1] === step[1] && time - end < step[1] ? end : time;
      }
    }
    return playback.sequence[playback.index]?.[0];
  }

  const liftBook = ["openBook", ...PAGE_FRAMES.slice(0, 3)];
  const turnBookPage = [...PAGE_FRAMES.slice(3), "turnPage", "reviewPage"];
  animatedClips.notes = [
    ...movingFrames(liftBook), ["working", 390],
    ...movingFrames(turnBookPage.slice(0, 4)), ["reviewPage", 560],
    ...movingFrames([...liftBook].reverse()),
  ];

  const expressions = {
    happy: "smile", shy: "attentive", curious: "attentive", gentle: "attentive", comfort: "concerned",
    serious: "attentive", angry: "concerned", concerned: "concerned", surprised: "surprised",
  };

  const substitutes = {
    blink: "idle", attentive: "idle", concerned: "idle", surprised: "speaking",
    prepareOther: "prepare", gestureOther: "gesture",
    openBook: "prepare", turnPage: "working", reviewPage: "working", smile: "settle",
    smileSpeaking: "speaking", seriousSpeaking: "speaking",
  };

  function clipFrame(sequence, age) {
    for (const [frame, duration] of sequence) {
      if (age < duration) return frame;
      age -= duration;
    }
    return null;
  }

  function portraitFrame(playback, time, portrait) {
    const { sequence, started } = playback;
    return portrait.isGesture(sequence) || sequence === workReaction
      || sequence === listen || sequence === listenFocus || sequence === acknowledge || sequence === glance
      ? sequentialFrame(playback, time) : clipFrame(sequence, (time - started) * portrait.tempo);
  }

  function completeFrame(texture) {
    return new PIXI.Texture(texture.baseTexture, texture.frame, undefined, undefined, 0, new PIXI.Point(.5, 1));
  }

  function sheetFrames(texture, names, offsets = []) {
    const width = texture.width / 2;
    const height = texture.height / 3;
    if (!Number.isInteger(width) || !Number.isInteger(height)) {
      throw new Error("Portrait atlas must have two columns and three rows");
    }
    return Object.fromEntries(names.map((name, index) => {
      const frame = new PIXI.Rectangle(index % 2 * width, Math.floor(index / 2) * height, width, height);
      // Registration moves the entire drawing to align cameras across sheets.
      const anchor = new PIXI.Point(0.5 + (offsets[index] || 0) / 512, 1);
      return [name, new PIXI.Texture(texture.baseTexture, frame, undefined, undefined, 0, anchor)];
    }));
  }

  class SecretaryPortrait {
    constructor(app, subtitle) {
      this.app = app;
      this.actor = new PIXI.Sprite();
      this.actor.anchor.set(0.5, 1);
      this.actor.visible = false;
      const index = subtitle?.parent === app.stage ? app.stage.getChildIndex(subtitle) : app.stage.children.length;
      app.stage.addChildAt(this.actor, index);
      this.cache = new Map();
      this.covers = new Set();
      this.recentTracks = new Map();
      this.request = 0;
      this.bounds = new PIXI.Rectangle();
    }

    get visible() { return this.actor.visible; }
    get hasGreetingTrack() { return Boolean(this.expressions?.fullGreet0); }
    get hasWorkTrack() { return Boolean(this.expressions?.fullWork5); }
    get hasListenTrack() { return Boolean(this.expressions?.[listeningPose]); }
    get hasWorkSpeech() { return Boolean(this.expressions?.fullWorkSpeaking); }

    isGesture(sequence) {
      return this.gestures && Object.values(this.gestures).includes(sequence);
    }

    get raisingGesture() {
      const clip = this.reactionPlayback;
      return !!clip && this.isGesture(clip.sequence)
        && clip.index < Math.floor(clip.sequence.length / 2);
    }

    cachedTexture(url, group = this.trackUrls) {
      group.add(url);
      if (!this.cache.has(url)) {
        const resource = PIXI.Texture.fromURL(url).then(async texture => {
          await this.app.renderer.prepare?.upload(texture);
          return texture;
        });
        this.cache.set(url, resource);
        resource.catch(() => {
          this.cache.delete(url);
          // fromURL also caches the failed ImageResource under the source URL.
          const failed = PIXI.utils.TextureCache[url];
          if (failed && !failed.valid) failed.destroy(true);
        });
      }
      return this.cache.get(url);
    }

    activateTracks(key) {
      // Keep the first pose for every role, and full motion for the last two
      // displayed roles. Superseded requests never displace a displayed role.
      this.trackUrls = this.recentTracks.get(key) || new Set();
      this.recentTracks.delete(key);
      this.recentTracks.set(key, this.trackUrls);
      if (this.recentTracks.size <= 2) return;
      const [oldest, urls] = this.recentTracks.entries().next().value;
      this.recentTracks.delete(oldest);
      for (const url of urls) {
        const pending = this.cache.get(url);
        if (!pending) continue;
        // A decode or GPU upload can outlive a switch away and back.
        pending.then(texture => {
          if (this.cache.get(url) !== pending || this.covers.has(url)) return;
          for (const retained of this.recentTracks.values()) if (retained.has(url)) return;
          this.cache.delete(url);
          texture.destroy(true);
        }, () => {});
      }
    }

    async load(url, art, roleReady) {
      const selection = ++this.request;
      if (!url) {
        this.selection = selection;
        this.resumePreload();
        this.actor.visible = false;
        return;
      }

      const { animation: primary, reactions, work, greeting, gesture, pages } = art.frames || {};
      const neutralUrl = art.greetingFrames?.[0];
      const neutral = neutralUrl ? this.cachedTexture(neutralUrl, this.covers).catch(error => {
        console.warn("[WallpaperScene] Portrait neutral:", error);
      }) : null;
      const additional = [
        [reactions, EXPRESSIONS, art.registration?.reactions],
        [work, WORK, art.registration?.work],
        [greeting, GREETING_FRAMES, art.registration?.greeting],
        [gesture, GESTURE_FRAMES, art.registration?.gesture],
        [pages, PAGE_FRAMES, art.registration?.pages],
      ];
      let frames;
      try {
        const texture = await this.cachedTexture(primary || url, this.covers);
        frames = primary ? sheetFrames(texture, PRIMARY, art.registration?.animation) : { idle: texture };
      } catch (error) {
        console.warn("[WallpaperScene] Portrait frames:", error);
      }
      const still = await neutral;
      if (!frames && !still && this.request === selection && primary && url !== primary && url !== neutralUrl) {
        try {
          frames = { idle: await this.cachedTexture(url, this.covers) };
        } catch (error) {
          console.warn("[WallpaperScene] Portrait fallback:", error);
        }
      }
      if (this.request !== selection || (!frames && !still)) return;

      // The displayed role still owns its motion until a replacement can be drawn.
      this.selection = selection;
      this.resumePreload();
      this.frames = still ? { ...frames, idle: completeFrame(still) } : frames;
      this.expressions = {};
      this.dialogFrames = art.dialogFrames || {};
      this.requestedMoods = new Set();
      this.gestures = {};
      this.idle = idleClips[art.motif] || idleClips.moon;
      // Resolve the same action for idle, clicks and early clicks during preload.
      // Dedicated character gestures take precedence over shared reactions.
      this.interactions = still ? {
        hand: "notes", head: "acknowledge", shoulder: art.motif === "stars" ? "notes" : "listen",
      } : interactionClips[art.motif] || {};
      this.tempo = art.motif === "stars" ? 1.2 : 1;
      this.hasAtlas = Boolean(frames?.working || still);
      this.warming = Boolean(still);
      this.nextIdle = performance.now() + 1500;
      this.idleIndex = 0;
      this.activity = null;
      this.reaction = null;
      this.idleClip = null;
      this.workPlayback = null;
      this.releasePlayback = null;
      this.frameName = null;
      this.actor.texture = this.frames.idle;
      this.actor.anchor.set(0.5, 1);
      this.currentFrame = null;
      this.actor.visible = true;
      this.activateTracks(primary || url);
      // A click can start its own track before the normal preload reaches it.
      // Both paths await the same complete set of registered drawings.
      const track = (zone, urls, names, clip) => {
        if (!urls?.length) return;
        let ready;
        this.tracks[zone] = () => ready ??= this.loadFullFrames(urls, names, selection).then(loaded => {
          if (loaded && clip && this.selection === selection) this.gestures[zone] = clip;
        });
      };
      const registerGesture = (zone, urls, prefix, first, ...holds) => {
        if (!urls?.length) return;
        const names = urls.map((_, index) => prefix + (index + first));
        // Only the greeting includes the neutral cover at index zero.
        const moving = first === 0 ? names.slice(1) : names;
        if (moving.length > 1) track(zone, urls, names, fullGestureClip(moving, ...holds));
      };
      this.tracks = {};
      track("notes", art.workFrames, FULL_WORK_FRAMES);
      track("listen", art.listenFrames, FULL_LISTEN_FRAMES);
      registerGesture("greeting", art.greetingFrames, "fullGreet", 0, 390);
      registerGesture("head", art.ribbonFrames, "fullRibbon", 1, 640);
      // Let the star appear, wink on the voice cue, then open both eyes again.
      registerGesture("hand", art.starFrames, "fullStar", 1, 210, 145, 420);
      roleReady();

      if (!this.hasAtlas) return;
      // Give the active workspace and speech priority. Switching again should
      // not queue every greeting and gesture for each intermediate role.
      await Promise.all([
        this.loadFullFrames(art.speakFrames, ["fullSpeaking"], selection),
        this.loadFullFrames(art.blinkFrames, ["fullBlink"], selection),
        this.loadFullFrames(art.workSpeakFrames, ["fullWorkSpeaking"], selection),
        this.tracks.notes?.(),
      ]);
      if (this.preloadPause) await this.preloadPause.promise;
      if (this.selection !== selection) return;
      await this.tracks.listen?.();
      if (this.preloadPause) await this.preloadPause.promise;
      if (this.selection !== selection) return;
      const extras = additional.map(async ([sheet, names, offsets]) => {
        if (!sheet) return;
        try {
          const texture = await this.cachedTexture(sheet);
          if (this.selection === selection) Object.assign(this.expressions, sheetFrames(texture, names, offsets));
        } catch (error) {
          console.warn("[WallpaperScene] Portrait expressions:", error);
        }
      });
      await Promise.all([...extras, this.tracks.greeting?.()]);
      if (this.selection === selection) this.warming = false;
    }

    async loadFullFrames(urls, names, selection) {
      if (!names.length || urls?.length !== names.length) return;
      try {
        const frames = await Promise.all(urls.map(url => this.cachedTexture(url)));
        if (this.selection !== selection) return;
        const size = frames[0].width;
        if (size < 1024 || frames.some(frame => frame.width !== size || frame.height !== size)) {
          throw new Error("Portrait action frames need matching square canvases of at least 1024 pixels");
        }
        for (const [index, frame] of frames.entries()) {
          this.expressions[names[index]] = completeFrame(frame);
        }
        return true;
      } catch (error) {
        console.warn("[WallpaperScene] Portrait action frames:", error);
      }
    }

    async prepareReaction(zone) {
      const name = this.interactions[zone] || zone;
      const prepare = this.tracks[zone] || this.tracks[name === "glance" || name === "acknowledge" ? "listen" : name];
      if (!prepare) return;
      // PIXI uploads several large textures per tick. Keep speculative batches
      // out of the foreground gesture, including its return to rest.
      if (this.warming) this.preloadPause ??= Promise.withResolvers();
      await prepare();
      // The upload callback runs inside a render cycle. Its cost belongs to
      // loading, not to the duration of the very first drawing.
      if (this.app.ticker?.started) await new Promise(resolve => requestAnimationFrame(resolve));
    }

    resumePreload() {
      this.preloadPause?.resolve();
      this.preloadPause = null;
    }

    sequence(name) {
      if (this.gestures?.[name]) return this.gestures[name];
      name = this.interactions?.[name] || name;
      if (this.gestures?.[name]) return this.gestures[name];
      if (name === "glance" && this.hasListenTrack) return glance;
      if (name === "notes" && this.hasWorkTrack) return workReaction;
      if (name === "listen") return this.hasListenTrack ? listen : clips.glance;
      if (name === "acknowledge") return this.hasListenTrack ? acknowledge : clips.glance;
      const expanded = animatedClips[name];
      return expanded?.every(([frame]) => this.frames[frame] || this.expressions[frame]) ? expanded : clips[name] || [];
    }

    idleFrame(time, activity) {
      if (!this.idleClip) {
        if (activity !== "thinking" && time < this.nextIdle) return null;
        // The first idle beat is a blink. Use it to warm the optional, larger
        // gestures without competing with a greeting immediately after a switch.
        if (activity === "idle" && this.idleIndex === 0) {
          this.tracks?.head?.();
          this.tracks?.hand?.();
        }
        const sequence = activity === "thinking" ? listenFocus
          : activity === "listening" ? conversation[this.listenIndex++ % conversation.length]
          : this.sequence(this.idle[this.idleIndex++ % this.idle.length]);
        this.idleClip = { sequence, started: time, index: 0 };
      }
      const frame = portraitFrame(this.idleClip, time, this);
      if (!frame) {
        this.idleClip = null;
        this.nextIdle = time + 1850 / this.tempo;
      }
      return frame;
    }

    prepareMood(pose) {
      const pair = this.dialogFrames?.[pose];
      if (!pair || this.requestedMoods.has(pose)) return;
      this.requestedMoods.add(pose);
      this.loadFullFrames(pair, [pose + "Closed", pose + "Open"], this.selection);
    }

    dialogFrame(pose, open) {
      this.prepareMood(pose);
      const name = pose + (open ? "Open" : "Closed");
      if (this.expressions[name]) return name;
      // Keep both halves of a syllable on one camera, including unnamed moods.
      if (this.expressions.fullSpeaking) return open ? "fullSpeaking" : "idle";
      if (this.warming) return "idle";
      if (open) {
        return pose === "happy" || pose === "gentle" ? "smileSpeaking"
          : pose === "serious" || pose === "concerned" || pose === "angry" || pose === "comfort" ? "seriousSpeaking"
          : "speaking";
      }
      return expressions[pose] || "idle";
    }

    frameAt({ time, pose, activity, reaction, prop, mouth, speaking, reduced }) {
      const talking = activity === "dialog" && (speaking || mouth > 0.085);
      if (talking || reduced || reaction) this.releasePlayback = null;
      if (talking) return this.dialogFrame(pose, mouth > 0.085);
      if (reaction && !reduced) {
        const frame = portraitFrame(this.reactionPlayback, time, this);
        if (frame) return frame;
        this.resumePreload();
        if (activity === "idle") return "idle";
      }
      if (this.releasePlayback) {
        const frame = sequentialFrame(this.releasePlayback, time);
        if (frame) return frame;
        this.releasePlayback = null;
      }
      if (activity === "thinking" && this.hasListenTrack) {
        return reduced ? listeningPose : this.idleFrame(time, activity);
      }
      if (prop >= 0 && !reduced && !this.warming) {
        return prop < 0.65 ? "prepareOther" : "gestureOther";
      }
      if (activity === "working" || activity === "thinking") {
        if (activity === "working" && this.hasWorkTrack) {
          if (reduced) return "fullWork4";
          if (!this.workPlayback) {
            this.workPlayback = { sequence: workEnter, index: 0, started: time };
            this.nextWorkDetail = time + 3800;
          }
          const frame = sequentialFrame(this.workPlayback, time);
          if (speaking && this.hasWorkSpeech && (!frame || frame === "fullWork4")) {
            return mouth > 0.085 ? "fullWorkSpeaking" : "fullWork4";
          }
          if (frame) return frame;
          if (time >= this.nextWorkDetail) {
            this.workPlayback = { sequence: workDetail, index: 0, started: time };
            this.nextWorkDetail = time + 5600;
            return workDetail[0][0];
          }
          return "fullWork4";
        }
        if (this.warming) return "idle";
        if (reduced || !this.expressions.turnPage) return "working";
        const age = time - this.activityStarted;
        if (this.expressions.page5) {
          const lift = liftBook[Math.floor(age / MOVE_FRAME_MS)];
          if (lift) return lift;
          const turnAge = age % (activity === "working" ? 5600 : 7500) - 3700;
          if (turnAge < 0) return "working";
          const turn = turnBookPage[Math.floor(turnAge / MOVE_FRAME_MS)];
          if (turn) return turn;
          return turnAge < 800 ? "reviewPage" : "working";
        }
        if (age < 170) return "openBook";
        const cycle = age % (activity === "working" ? 5800 : 7600);
        return cycle >= 3900 && cycle < 4360 ? "turnPage"
          : cycle >= 4360 && cycle < 4750 ? "reviewPage" : "working";
      }
      if (expressions[pose] || activity === "dialog") return this.dialogFrame(pose, false);
      if ((activity === "idle" || activity === "listening") && !reduced) return this.idleFrame(time, activity) || "idle";
      return "idle";
    }

    tick(state) {
      if (!this.visible) return;
      if (state.activity !== this.activity || state.reaction !== this.reaction) {
        this.idleClip = null;
        if (state.activity !== this.activity) {
          this.activityStarted = state.time;
          if (state.activity === "listening") this.listenIndex = 0;
          this.workPlayback = null;
          // Carry the visible drawing across mode boundaries. A text token can
          // precede audio by seconds, so release until the speaking cue arrives.
          const listenIndex = FULL_LISTEN_FRAMES.indexOf(this.frameName);
          const workIndex = FULL_WORK_FRAMES.indexOf(this.frameName === "fullWorkSpeaking" ? "fullWork4" : this.frameName);
          if (listenIndex >= 0 && state.activity === "thinking") {
            this.releasePlayback = null;
            this.idleClip = {
              sequence: listenFocus, index: Math.min(listenIndex + 1, listenEnter.length), started: state.time,
            };
          } else if (workIndex >= 0 && state.activity === "working") {
            this.releasePlayback = null;
            this.workPlayback = { sequence: workEnter, index: workIndex + 1, started: state.time };
            this.nextWorkDetail = state.time + 3800;
          } else if (!this.releasePlayback && (listenIndex > 0 || workIndex > 0)) {
            const sequence = listenIndex > 0 ? listenExit : workExit;
            this.releasePlayback = {
              sequence, index: Math.max(0, sequence.length - Math.max(workIndex, listenIndex)), started: state.time,
            };
          }
        }
        if (state.reaction !== this.reaction) {
          const zone = state.reaction?.zone;
          const sequence = this.sequence(zone);
          this.reactionPlayback = { sequence, started: state.time, index: 0 };
        }
        this.activity = state.activity;
        this.reaction = state.reaction;
        this.nextIdle = state.activity === "listening" && !this.releasePlayback
          ? state.time : state.time + 1400 / this.tempo;
      }
      const name = this.hasAtlas ? this.frameAt(state) : "idle";
      this.present(name);
      const { width, height } = this.app.screen;
      const idle = this.frames.idle;
      const fit = Math.min(width * 0.92 / idle.width, height * FRAMING / idle.height);
      const margin = idle.width * fit * 0.5;
      const x = Math.min(width - margin, Math.max(margin, width * state.targetX));
      this.actor.scale.set(fit * idle.width / this.actor.texture.width);
      const bottom = height + (this.hasAtlas ? 2 : 0);
      this.actor.position.set(x, bottom);
      // Interaction regions stay attached to the neutral crop throughout a clip.
      this.bounds.x = x - idle.width * fit / 2;
      this.bounds.y = bottom - idle.height * fit;
      this.bounds.width = idle.width * fit;
      this.bounds.height = idle.height * fit;
    }

    present(name) {
      if (name === "blink" && this.expressions.fullBlink) name = "fullBlink";
      const frame = (name === "idle" && this.expressions.fullGreet0) || this.frames[name] || this.expressions[name]
        || this.frames[substitutes[name]] || this.frames.idle;
      if (this.currentFrame === frame && this.frameName === name) return;
      this.currentFrame = frame;
      this.frameName = name;
      this.actor.texture = frame;
      if (this.hasAtlas) this.actor.anchor.copyFrom(frame.defaultAnchor);
    }
  }

  window.SecretaryPortrait = SecretaryPortrait;
})();
