import { StreetView } from "./editor/street-view.ts";
import { Postcard } from "./editor/postcard.ts";
import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { inject, track } from "@vercel/analytics";
import { injectSpeedInsights } from "@vercel/speed-insights";
import { createAnalytics } from "./analytics.ts";
import { World, N, WATER_Y } from "./model/world.ts";
import { walkProfile } from "./model/walk-profile.ts";
import { Terrain } from "./scene/terrain.ts";
import { createMaterials, U } from "./scene/materials.ts";
import { skyAt, LightMap } from "./scene/lighting.ts";
import { createPipeline } from "./scene/pipeline.ts";
import { App, QUALITY, readQuality } from "./editor/app.ts";
import { Gulls, People, Fish, planSchools } from "./scene/life.ts";
import { seagrassCells } from "./geometry/scatter.ts";
import { Villagers, CROWDS, walkGraph, villagerVisits, type Paths } from "./model/villagers.ts";
import { villagerHomes, lookoutLanterns } from "./model/house-model.ts";
import { navGrid } from "./model/voyages.ts";
import { Contraband } from "./scene/contraband.ts";
import { Harbour } from "./scene/harbour.ts";
import { VillageSloop } from "./scene/sloop.ts";
import { FishingSkiffs } from "./scene/skiffs.ts";
import { Tools } from "./editor/tools/tools.ts";
import { UI } from "./editor/ui/ui.ts";
import { Ambience } from "./editor/sound.ts";
import { ambienceMix } from "./model/ambience.ts";
import { FEEL, expBlend, reducedMotion } from "./feel.ts";

async function boot() {
  // Initialize Vercel Web Analytics and Speed Insights
  inject();
  injectSpeedInsights();
  const loading = document.createElement("div");
  loading.id = "loading"; loading.textContent = "Carving the cove…";
  document.body.appendChild(loading);
  const params = new URLSearchParams(location.search);
  const forceWebGL = params.has("webgl");
  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL });
  const maxDpr = params.has("dpr") ? +params.get("dpr")! : Infinity;
  const ratio = (quality: keyof typeof QUALITY) => Math.min(window.devicePixelRatio, maxDpr, QUALITY[quality].dpr);
  renderer.setPixelRatio(ratio(readQuality()));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.prepend(renderer.domElement);
  await renderer.init();

  const world = new World();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.1, 900);

  const lightMap = new LightMap();
  const terrain = new Terrain(world);
  const mats = createMaterials({ paint: terrain.paintTex, water: terrain.waterTex, light: lightMap.texture });
  terrain.setMaterial(mats.terrain);
  scene.add(terrain.mesh, terrain.seabed, terrain.skirt);
  scene.backgroundNode = mats.background;

  // the sea: a big disc of water; finer near the cove for the swell
  const wg = new THREE.PlaneGeometry(700, 700, 140, 140);
  wg.rotateX(-Math.PI / 2); wg.translate(N / 2, WATER_Y, N / 2);
  const water = new THREE.Mesh(wg, mats.water);
  water.renderOrder = 2; water.frustumCulled = false;
  scene.add(water);

  // lights
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.castShadow = true;
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  const extent = N * 0.75; // half the diagonal plus room for rooflines
  sc.left = -extent; sc.right = extent; sc.top = extent; sc.bottom = -extent; sc.near = 1; sc.far = 160;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04; sun.shadow.radius = 3;
  const center = new THREE.Vector3(N / 2, 1, N / 2);
  sun.target.position.copy(center);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  scene.add(sun, sun.target, hemi);

  const { pipeline, setShading } = createPipeline(renderer, scene, camera);
  let quality: keyof typeof QUALITY | null = null;
  function applyShading() {
    if (quality !== app.settings.quality) {
      quality = app.settings.quality;
      const size = QUALITY[quality].shadow;
      if (sun.shadow.mapSize.x !== size || sun.shadow.mapSize.y !== size) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      }
      sun.shadow.radius = 3 * size / 2048;
      renderer.setPixelRatio(ratio(quality));
      mats.water.colorNode = quality === "Light" ? mats.plainSea : mats.reflectedSea;
      mats.water.needsUpdate = true;
      terrain.setReflections(quality !== "Light");
    }
    U.badHatch.value = FEEL.switches.patternInvalidGhost ? 1 : 0;
    setShading(app.settings.shading);
  }

  const controls = new OrbitControls(camera, renderer.domElement);
  // Look down the harbour, keeping the stalls below the cliff houses.
  controls.target.set(center.x, 2, center.z);
  camera.position.set(center.x + 7, 23, center.z + 39);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  // low, upward-looking shots are allowed: the camera may drop below its target (polar > 90°),
  // and a ground clamp after every update keeps it above the terrain and the sea
  controls.minDistance = 2.5; controls.maxDistance = 110;
  controls.minPolarAngle = 0.12; controls.maxPolarAngle = 1.78;
  controls.zoomToCursor = true;
  controls.mouseButtons = { LEFT: null as any, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: null as any, TWO: THREE.TOUCH.DOLLY_ROTATE };
  controls.screenSpacePanning = false;
  renderer.domElement.addEventListener("contextmenu", e => e.preventDefault());

  const sky = skyAt(16);
  const haze = scene.fog = new THREE.Fog(0xffffff, 35, 155);
  const app = new App({ renderer, scene, camera, controls, world, terrain, mats, lightMap, water });
  let skyHour = NaN;
  function applySky(hour: number) {
    if (hour !== skyHour) {
      skyHour = hour;
      skyAt(hour, sky);
      haze.color.copy(sky.fog);
      sun.color.copy(sky.sun); sun.intensity = sky.sunI;
      sun.position.copy(center).addScaledVector(sky.dir, 80);
      hemi.color.copy(sky.sky); hemi.groundColor.copy(sky.ground); hemi.intensity = sky.hemiI;
      U.night.value = sky.night; U.sunDir.value.copy(sky.dir); U.sunColor.value.copy(sky.sun);
      U.skyTop.value.copy(sky.top); U.skyHorizon.value.copy(sky.horizon);
    }
    haze.near = street.active ? 18 : Math.max(18, camera.position.distanceTo(controls.target) - 4);
    haze.far = haze.near + 145;
  }

  // saved village or the starter cove
  if (params.has("fresh") || !app.restore()) app.starter();
  app.rebuildAll();

  // ---------- keyboard camera: eased 45° turns, eased zoom, reset ----------
  const HOME_POS = camera.position.clone(), HOME_TARGET = controls.target.clone();
  let orbitPending = 0, zoomPending = 0;
  let resetAnim: { t: number; fp: THREE.Vector3; ft: THREE.Vector3 } | null = null;
  const _off = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
  // OrbitControls advances autoRotate in seconds when passed the frame delta.
  controls.autoRotateSpeed = 0.32;
  const stopTour = () => { controls.autoRotate = false; };
  window.addEventListener("pointerdown", stopTour, true);
  window.addEventListener("wheel", stopTour, { passive: true });
  window.addEventListener("keydown", e => {
    if (!["o", "u", "n"].includes(e.key.toLowerCase())) stopTour();
  });
  const cam = {
    tour: () => {
      resetAnim = null; orbitPending = zoomPending = 0;
      controls.autoRotate = !controls.autoRotate;
    },
    orbit: (d: number) => { orbitPending += d * Math.PI / 4; resetAnim = null; },
    zoom: (d: number) => { zoomPending += d * 0.3; resetAnim = null; },
    reset: () => {
      orbitPending = zoomPending = 0;
      if (reducedMotion()) { controls.target.copy(HOME_TARGET); camera.position.copy(HOME_POS); resetAnim = null; return; }
      resetAnim = { t: 0, fp: camera.position.clone(), ft: controls.target.clone() };
    },
  };
  function updateCamera(dt: number) {
    if (Math.abs(orbitPending) > 1e-4) {
      const k = FEEL.switches.frameSafeCamera ? expBlend(FEEL.cameraOrbitSmoothRatePerSec, dt) : Math.min(1, dt * 10);
      const s = reducedMotion() ? orbitPending : orbitPending * k;
      _off.subVectors(camera.position, controls.target).applyAxisAngle(_up, -s);
      camera.position.copy(controls.target).add(_off); orbitPending -= s;
    }
    if (Math.abs(zoomPending) > 1e-4) {
      const k = FEEL.switches.frameSafeCamera ? expBlend(FEEL.cameraZoomSmoothRatePerSec, dt) : Math.min(1, dt * 10);
      const s = reducedMotion() ? zoomPending : zoomPending * k;
      _off.subVectors(camera.position, controls.target);
      const d = THREE.MathUtils.clamp(_off.length() * Math.exp(s), controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target).add(_off.setLength(d)); zoomPending -= s;
    }
    if (resetAnim) {
      const rate = 1000 / Math.max(1, FEEL.cameraResetDurationMs);
      resetAnim.t = Math.min(1, resetAnim.t + dt * rate);
      const e = 1 - Math.pow(1 - resetAnim.t, 3);
      controls.target.lerpVectors(resetAnim.ft, HOME_TARGET, e); camera.position.lerpVectors(resetAnim.fp, HOME_POS, e);
      if (resetAnim.t >= 1) resetAnim = null;
    }
  }
  const gulls = new Gulls();
  scene.add(gulls.group);
  const fish = new Fish();
  const harbour = new Harbour();
  scene.add(fish.group, harbour.group);
  // villagers follow the world: resync (throttled) whenever it changes
  const villagers = new Villagers(), people = new People();
  scene.add(people.group);
  // the night trade: replanned with the villagers, posed from the hour dial
  const smuggling = new Contraband(mats.building);
  scene.add(smuggling.group);
  // the village sloop: out past the map edge by day, alongside the pier head at night
  const sloop = new VillageSloop(mats.building, terrain.waterTex.wake);
  const skiffs = new FishingSkiffs(mats.building);
  scene.add(sloop.group, skiffs.group);
  let seenVersion = -1, walkedVersion = -1, sinceSync = 1;
  let paths: Paths = world;
  function updateVillagers(dt: number) {
    sinceSync += dt;
    const density = CROWDS[app.settings.crowd].density;
    if (density !== villagers.density) { villagers.density = density; seenVersion = walkedVersion = -1; sinceSync = 1; }
    // people re-route straight away (cheap), so nobody walks a deleted plank;
    // the boat planners are heavier and wait for edits to settle
    let homes: ReturnType<typeof villagerHomes> | null = null;
    let visits: ReturnType<typeof villagerVisits> | null = null;
    if (world.version !== walkedVersion) { walkedVersion = world.version;
      paths = walkGraph(world, (e, a, b) => walkProfile(world, e, a, b));
      homes = villagerHomes(world); visits = villagerVisits(world);
      villagers.sync(paths, homes, visits);
    }
    if (world.version !== seenVersion && sinceSync > 0.3) { seenVersion = world.version; sinceSync = 0;
      homes ??= villagerHomes(world); visits ??= villagerVisits(world);
      sloop.replan(world);
      const rowGrid = navGrid(world, false);
      skiffs.replan(world, sloop.berth, rowGrid);
      smuggling.replan(world, lookoutLanterns(world), homes, [...sloop.berth, ...skiffs.berths], paths, rowGrid);
      const schools = planSchools(world, seagrassCells(world));
      fish.plan(schools);
      harbour.plan(world, villagers.people, schools, id => app.chimney(id), homes, visits);
    }
    villagers.update(paths, dt, app.hour);
    const resident = tools.resident;
    if (resident && (resident.gone || !resident.vis || !villagers.people.includes(resident))) {
      if (street.following === resident) street.exit();
      tools.select(null);
    }
    street.update(dt, paths);
    people.update(villagers.people, app.time, street.following);
    smuggling.update(app.hour, app.time);
    sloop.update(app.hour, app.time);
    skiffs.update(app.hour, app.time);
  }
  /** Never let the camera sink into the land or the water; ease the target up with it so orbiting stays smooth. */
  function keepAboveGround() {
    const p = camera.position;
    const inside = p.x > 0 && p.z > 0 && p.x < N && p.z < N;
    const g = inside ? world.height(p.x, p.z) : -99;
    const floor = Math.max(g, WATER_Y) + 0.35;
    if (p.y < floor) { const dy = floor - p.y; p.y = floor; if (controls.target.y < floor - 0.5) controls.target.y += dy * 0.5; }
  }
  // ambient sound follows what's around the camera target (mix recomputed a few times a second)
  const sound = new Ambience();
  let heard = ambienceMix(world, { x: controls.target.x, z: controls.target.z, dist: 30, night: 0 }), sinceMix = 0;
  function updateSound(dt: number) {
    sinceMix += dt;
    if (sinceMix > 0.4 && sound.enabled) {
      sinceMix = 0;
      heard = ambienceMix(world, {
        x: controls.target.x, z: controls.target.z,
        dist: camera.position.distanceTo(controls.target),
        night: U.night.value, hour: app.hour,
        people: villagers.people, venues: harbour.venues,
        sailing: (sloop.moving ? 1 : 0) + skiffs.moving * 0.6,
      });
    }
    sound.update(dt, heard);
  }
  const street = new StreetView(camera, controls);
  street.onStep = style => sound.play(style === "path" ? "footStone" : style === "rope" ? "footRope" : "footDeck");
  const tools = new Tools(app, renderer.domElement, villagers);
  tools.onFollow = resident => {
    orbitPending = zoomPending = 0; resetAnim = null;
    street.enter(resident);
  };
  tools.onWalk = target => {
    orbitPending = zoomPending = 0; resetAnim = null;
    if (street.enterWalk(paths, target)) tools.select(null);
  };
  const customEvents = import.meta.env.PROD && !params.has("test") && import.meta.env.VITE_CUSTOM_EVENTS !== "false";
  const analytics = createAnalytics(customEvents ? track : undefined);
  tools.onPlacement = analytics.placement;
  tools.onSound = (verb, opts) => sound.play(verb, opts);
  tools.onResetStreak = () => sound.resetStreak();
  const ui = new UI(app, tools, cam, sound);
  const renderClean = () => {
    app.update(0);
    applySky(app.hour);
    gulls.update(app.time, U.night.value);
    fish.update(app.time, U.night.value);
    updateVillagers(0);
    if (!street.active) { controls.update(0); keepAboveGround(); }
    harbour.update(app.time, U.night.value, camera, app.hour);
    tools.frame();
    applyShading();
    pipeline.render();
  };
  const postcard = new Postcard(app, tools, renderClean, () => ui.refreshTime(), msg => ui.toast(msg));
  ui.onPostcard = () => postcard.enter();
  app.onSaveError = message => ui.toast(message);
  if (app.saveError) ui.toast(app.saveError);
  const flushSave = () => { tools.cancelDrag(); tools.endChain(); app.commit(); app.save(); };
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushSave(); });
  if (params.has("clean")) document.querySelectorAll<HTMLElement>(".ui").forEach(e => (e.style.display = "none"));

  // ---------- frugal render loop: capped fps, idle throttle, pause when hidden ----------
  let last = performance.now(), acc = 0, lastInput = performance.now();
  const markInput = () => { lastInput = performance.now(); };
  for (const ev of ["pointermove", "pointerdown", "wheel", "keydown", "touchstart"]) window.addEventListener(ev, markInput, { passive: true });
  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
  (window as any).__grotto = { app, world, camera, controls, renderer, scene, applySky, tools, ui, postcard, villagers, updateVillagers, smuggling, sloop, skiffs, fish, harbour, sound, ambienceMix, feel: FEEL };
  const fpsCap = () => (document.hidden ? 0 : !document.hasFocus() || performance.now() - lastInput > 6000 ? Math.min(30, app.settings.fps) : app.settings.fps);
  function frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const cap = fpsCap();
    if (cap === 0) return;
    acc += dt;
    if (acc < 1 / cap - 0.002) return;
    const step = acc; acc = 0;
    renderStep(step);
  }
  function renderStep(step: number) {
    if (!street.active) { tools.panCamera(step); updateCamera(step); }
    app.update(step);
    applySky(app.hour);
    gulls.update(app.time, U.night.value);
    fish.update(app.time, U.night.value);
    updateVillagers(step);
    updateSound(step);
    if (!street.active) { controls.update(step); keepAboveGround(); }
    harbour.update(app.time, U.night.value, camera, app.hour);
    tools.frame(step);
    applyShading();
    pipeline.render();
  }
  if (params.has("test")) {
    // Read the editor as a player sees it, without serializing the entire saved cove.
    (window as any).render_game_to_text = () => JSON.stringify({
      axes: "x east, y up, z south", tool: tools.tool, selection: tools.sel,
      resident: tools.resident?.id ?? null, streetView: street.active,
      category: ui.panel.querySelector("[data-group][aria-pressed=true]")?.textContent ?? null,
      piece: ui.panel.querySelector<HTMLElement>("[data-item][aria-pressed=true]")?.dataset.item ?? null,
      grid: N, houses: world.houses.size, props: world.props.size,
    });
    (window as any).advanceTime = (ms: number) => {
      const steps = Math.max(1, Math.round(ms / (1000 / 60)));
      for (let i = 0; i < steps; i++) renderStep(ms / 1000 / steps);
    };
    (window as any).__grotto.snap = async (hour?: number) => {
      if (hour !== undefined) { app.hour = hour; ui.refreshTime(); }
      app.update(0); applySky(app.hour); gulls.update(app.time + 3, U.night.value); updateVillagers(0); fish.update(app.time + 3, U.night.value);
      if (!street.active) { controls.update(0); keepAboveGround(); }
      harbour.update(app.time + 3, U.night.value, camera, app.hour); tools.frame(); applyShading();
      await renderer.compileAsync(scene, camera).catch(() => {});
      pipeline.render();
      return renderer.domElement.toDataURL("image/png");
    };
  } else renderer.setAnimationLoop(frame);
  loading.remove();
}

boot().catch(err => {
  console.error(err);
  const f = document.createElement("div");
  f.id = "fallback";
  const box = document.createElement("div");
  const h = document.createElement("h2"); h.textContent = "The cove couldn't load";
  const p1 = document.createElement("p"); p1.textContent = String(err?.message ?? err);
  const p2 = document.createElement("p"); p2.textContent = "Try a recent Chrome, Edge, Safari or Firefox.";
  box.append(h, p1, p2); f.append(box);
  document.body.appendChild(f);
});
