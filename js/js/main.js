
// PROJECT APEX - entry point. Wires simulation, rendering, input, HUD and performance monitor together.

const showFatal = (error) => {
  console.error(error);
  const overlay = document.getElementById('helpOverlay');
  const box = document.getElementById('fatal');
  if (overlay) overlay.hidden = false;
  if (box) {
    box.hidden = false;
    box.textContent = (error && error.userMessage) || `Startup failed:\n${error && error.stack ? error.stack : error}`;
  }
};

try {
  const { THREE, threeSource } = await import('./three-loader.js');
  const { Track, SURFACE_PROPERTIES } = await import('./track/track-model.js');
  const { APEX_CIRCUIT } = await import('./track/circuit-data.js');
  const { Simulation } = await import('./sim/simulation.js');
  const { buildScene } = await import('./render/scene-builder.js');
  const { createCarModel } = await import('./render/car-model.js');
  const { CameraController } = await import('./render/camera-controller.js');
  const { GRAPHICS_PRESETS, PRESET_ORDER, AdaptiveResolution } = await import('./render/graphics-settings.js');
  const { KeyboardInput } = await import('./input/keyboard-input.js');
  const { GamepadMonitor } = await import('./input/gamepad-monitor.js');
  const { Hud } = await import('./ui/hud.js');
  const { PerformanceMonitor } = await import('./ui/performance-monitor.js');

  const canvas = document.getElementById('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const track = new Track(APEX_CIRCUIT.controlPoints, APEX_CIRCUIT);
  const simulation = new Simulation(track);
  const vehicle = simulation.vehicle;

  const world = buildScene(track);
  const carModel = createCarModel(vehicle.config);
  world.scene.add(carModel.root);

  const camera = new THREE.PerspectiveCamera(62, 1, 0.4, 2000);
  const cameraController = new CameraController(camera, track, carModel);

  const keyboard = new KeyboardInput();
  const hud = new Hud(document.getElementById('hud'), vehicle.config.maxRpm, vehicle.config.idleRpm);
  const performanceMonitor = new PerformanceMonitor(document.getElementById('perfText'), document.getElementById('perfGraph'));
  const gamepadPanel = document.getElementById('gamepadPanel');
  const gamepadMonitor = new GamepadMonitor(gamepadPanel);
  const helpOverlay = document.getElementById('helpOverlay');
  const adaptive = new AdaptiveResolution();

  // ---- Graphics state ----
  let presetName = 'low'; // safest default for the N150
  try { presetName = localStorage.getItem('apex.preset') || 'low'; } catch (e) { /* storage unavailable */ }
  if (!GRAPHICS_PRESETS[presetName]) presetName = 'low';
  let renderScale = GRAPHICS_PRESETS[presetName].maxRenderScale;

  function resizeRenderer() {
    const preset = GRAPHICS_PRESETS[presetName];
    const pixelRatio = Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio);
    renderer.setPixelRatio(pixelRatio * renderScale);
    renderer.setSize(window.innerWidth, window.innerHeight, false); // CSS size is set by the stylesheet
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }

  function applyPreset(name) {
    presetName = name;
    const preset = GRAPHICS_PRESETS[name];
    renderScale = preset.maxRenderScale;
    camera.far = preset.cameraFar;
    world.setFog(preset.fogFar);
    world.setShadowsEnabled(preset.shadows, renderer);
    carModel.setCastShadows(preset.shadows);
    carModel.setBlobShadowVisible(!preset.shadows);
    adaptive.reset();
    resizeRenderer();
    try { localStorage.setItem('apex.preset', name); } catch (e) { /* ignore */ }
  }
  applyPreset(presetName);
  window.addEventListener('resize', resizeRenderer);

  // ---- Game state ----
  let paused = false;
  let started = false;
  const controls = { steer: 0, throttle: 0, brake: 0 };
  const pose = { x: 0, z: 0, yaw: 0, roll: 0, pitch: 0, steer: 0 };
  const motion = { speed: 0, yawRate: 0, velocityX: 0, velocityZ: 0 };
  const hudSnapshot = {
    speedKmh: 0, gearLabel: '1', rpm: 0, automatic: true, cameraMode: 'chase', throttle: 0, brake: 0,
    lap: simulation.lap, lateralG: 0, longitudinalG: 0, surfaceName: 'asphalt',
    tractionControl: true, tractionControlActive: false, abs: true, absActive: false,
  };
  const spinFor = (index) => simulation.getWheelSpin(index);

  const setHelp = (visible) => {
    helpOverlay.hidden = !visible;
    if (visible) { paused = true; }
    else { paused = false; started = true; lastTime = performance.now(); }
  };

  function handleAction(action) {
    const transmission = vehicle.transmission;
    switch (action) {
      case 'shiftUp': if (!transmission.automatic) transmission.shiftUp(); break;
      case 'shiftDown': if (!transmission.automatic) transmission.shiftDown(); break;
      case 'toggleAutomatic':
        transmission.automatic = !transmission.automatic;
        hud.notify(transmission.automatic ? 'Automatic gearbox' : 'Manual gearbox (E / Q)');
        break;
      case 'toggleReverse':
        if (transmission.toggleReverse(Math.abs(vehicle.u))) hud.notify(transmission.reverse ? 'Reverse' : 'Forward');
        else hud.notify('Stop the car to change direction');
        break;
      case 'cycleCamera': hud.notify(`Camera: ${cameraController.cycle()}`); break;
      case 'resetToTrack': simulation.resetToTrack(); hud.notify('Reset to track'); break;
      case 'resetToStart': simulation.resetToStart(); hud.notify('Back to the start'); break;
      case 'toggleTractionControl':
        vehicle.tractionControlEnabled = !vehicle.tractionControlEnabled;
        hud.notify(`Traction control ${vehicle.tractionControlEnabled ? 'on' : 'off'}`);
        break;
      case 'toggleAbs':
        vehicle.absEnabled = !vehicle.absEnabled;
        hud.notify(`ABS ${vehicle.absEnabled ? 'on' : 'off'}`);
        break;
      case 'cycleGraphics': {
        const next = PRESET_ORDER[(PRESET_ORDER.indexOf(presetName) + 1) % PRESET_ORDER.length];
        applyPreset(next);
        hud.notify(`Graphics: ${GRAPHICS_PRESETS[next].label}`);
        break;
      }
      case 'toggleAdaptiveResolution':
        adaptive.enabled = !adaptive.enabled;
        hud.notify(`Adaptive resolution ${adaptive.enabled ? 'on' : 'off'}`);
        break;
      case 'togglePerformanceDetails': performanceMonitor.toggleDetails(); break;
      case 'toggleGamepadMonitor': gamepadMonitor.toggle(); break;
      case 'togglePause':
        paused = !paused;
        hud.notify(paused ? 'Paused' : 'Resumed', paused ? 3600 : 1);
        lastTime = performance.now();
        break;
      case 'toggleHelp': setHelp(helpOverlay.hidden); break;
      default: break;
    }
  }

  window.addEventListener('keydown', (event) => {
    if (event.code === 'Enter' && !helpOverlay.hidden) setHelp(false);
  });
  document.getElementById('startButton')?.addEventListener('click', () => { if (!helpOverlay.hidden) setHelp(false); });
  // Inside an embedded preview (e.g. Replit) the page only receives keys after it has been clicked.
  window.addEventListener('pointerdown', () => window.focus());

  // ---- Main loop ----
  let lastTime = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - lastTime) / 1000;
    lastTime = now;
    if (dt <= 0) return;
    if (dt > 0.25) dt = 0.25; // after a tab switch, do not try to catch up

    for (const action of keyboard.consumeActions()) handleAction(action);
    gamepadMonitor.update(now);

    let steps = 0;
    if (!paused) {
      keyboard.update(dt, Math.abs(vehicle.u));
      controls.steer = keyboard.steer;
      controls.throttle = keyboard.throttle;
      controls.brake = keyboard.brake;
      steps = simulation.update(dt, controls);
    }

    simulation.getRenderPose(pose);
    motion.speed = vehicle.speed;
    motion.yawRate = vehicle.r;
    motion.velocityX = vehicle.worldVelocityX;
    motion.velocityZ = vehicle.worldVelocityZ;

    carModel.update(pose, spinFor);
    world.followCar(pose.x, pose.z);
    cameraController.update(Math.min(dt, 0.05), pose, motion);

    renderer.render(world.scene, camera);

    performanceMonitor.frame(dt, steps);
    if (!paused) {
      const newScale = adaptive.update(dt, renderScale, GRAPHICS_PRESETS[presetName]);
      if (newScale !== renderScale) { renderScale = newScale; resizeRenderer(); }
    }
    performanceMonitor.refresh({
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      renderScale,
      preset: GRAPHICS_PRESETS[presetName].label,
      canvasWidth: renderer.domElement.width,
      canvasHeight: renderer.domElement.height,
      adaptive: adaptive.enabled,
    });

    const s = hudSnapshot;
    s.speedKmh = vehicle.speedKmh;
    s.gearLabel = vehicle.transmission.gearLabel;
    s.rpm = vehicle.engineRpm;
    s.automatic = vehicle.transmission.automatic;
    s.cameraMode = cameraController.mode;
    s.throttle = controls.throttle;
    s.brake = controls.brake;
    s.lap = simulation.lap;
    s.lateralG = vehicle.lateralG;
    s.longitudinalG = vehicle.longitudinalG;
    s.surfaceName = SURFACE_PROPERTIES[simulation.surfaceUnderCar].name;
    s.tractionControl = vehicle.tractionControlEnabled;
    s.tractionControlActive = vehicle.tractionControlActive;
    s.abs = vehicle.absEnabled;
    s.absActive = vehicle.absActive;
    hud.update(dt, s);
  }

  console.info(`PROJECT APEX: Three.js r${THREE.REVISION} loaded from ${threeSource}`);
  setHelp(true); // show controls first; Enter / H starts the session
  helpOverlay.querySelector('.start').textContent = 'Press H or Enter to start driving.';
  requestAnimationFrame(frame);

  // Debug handle for testing from the console / automated tests
  window.apex = { simulation, vehicle, track, renderer, camera, world, carModel, cameraController, applyPreset };
} catch (error) {
  showFatal(error);
}
