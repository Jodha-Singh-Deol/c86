import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';

/* ======================================================================
   CONSTANTS
====================================================================== */
const ARENA_RADIUS = 58;
const GRAVITY = -24;
const PLAYER_HEIGHT = 1.7;
const PLAYER_RADIUS = 0.4;
const WALK_SPEED = 6.2;
const SPRINT_SPEED = 10.5;
const JUMP_SPEED = 8;
const ACCEL = 45;
const DAMP = 10;

/* ======================================================================
   AUDIO — lightweight procedural sound effects (no external assets)
====================================================================== */
class SFX {
  constructor() {
    this.ctx = null;
  }
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  tone(freq, dur, type = 'sine', vol = 0.2, freqEnd = null) {
    const ctx = this.ensure();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (freqEnd !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), ctx.currentTime + dur);
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + dur);
  }
  noise(dur, vol = 0.2, filterFreq = 2000) {
    const ctx = this.ensure();
    const bufferSize = ctx.sampleRate * dur;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start();
  }
  shot() {
    this.noise(0.12, 0.5, 4500);
    this.tone(140, 0.08, 'square', 0.15, 60);
  }
  reload() {
    this.tone(300, 0.06, 'square', 0.08);
    setTimeout(() => this.tone(500, 0.08, 'square', 0.1), 220);
  }
  empty() {
    this.tone(120, 0.05, 'square', 0.08);
  }
  zombieHit() {
    this.noise(0.08, 0.25, 1200);
  }
  zombieDeath() {
    this.tone(180, 0.35, 'sawtooth', 0.18, 40);
  }
  zombieGroan() {
    const f = 60 + Math.random() * 40;
    this.tone(f, 0.5 + Math.random() * 0.4, 'sawtooth', 0.06, f * 0.6);
  }
  playerHurt() {
    this.noise(0.2, 0.3, 800);
    this.tone(90, 0.2, 'sawtooth', 0.12, 40);
  }
  pickup() {
    this.tone(520, 0.08, 'sine', 0.15, 900);
  }
  waveStart() {
    this.tone(200, 0.4, 'sawtooth', 0.15, 400);
  }
  gameOver() {
    this.tone(200, 1.2, 'sawtooth', 0.2, 40);
  }
}
const sfx = new SFX();

/* ======================================================================
   UTIL
====================================================================== */
function rand(min, max) { return min + Math.random() * (max - min); }
function randInt(min, max) { return Math.floor(rand(min, max + 1)); }
function dist2D(ax, az, bx, bz) { return Math.hypot(ax - bx, az - bz); }

/* ======================================================================
   GAME
====================================================================== */
class Game {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.clock = new THREE.Clock();

    this.state = 'menu'; // menu | playing | paused | gameover
    this.score = 0;
    this.kills = 0;
    this.wave = 0;

    this.obstacles = []; // {x, z, radius}
    this.zombies = [];
    this.pickups = [];
    this.bloodParticles = [];
    this.tracers = [];

    this.keys = {};
    this.mouseDown = false;

    this._initThree();
    this._buildArena();
    this._initPlayer();
    this._initUI();
    this._initInput();

    this.loadingScreen = document.getElementById('loading-screen');
    this.loadingScreen.classList.add('hidden');

    this._animate = this._animate.bind(this);
    requestAnimationFrame(this._animate);
  }

  /* ---------------- THREE SETUP ---------------- */
  _initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x02030a);
    this.scene.fog = new THREE.FogExp2(0x060a14, 0.02);

    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 300);

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Lighting: dark night with moonlight + player flashlight
    const ambient = new THREE.AmbientLight(0x3a4a70, 0.85);
    this.scene.add(ambient);

    const moon = new THREE.DirectionalLight(0x8ea6ff, 0.8);
    moon.position.set(-40, 60, -20);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    moon.shadow.camera.left = -70;
    moon.shadow.camera.right = 70;
    moon.shadow.camera.top = 70;
    moon.shadow.camera.bottom = -70;
    moon.shadow.camera.far = 150;
    moon.shadow.bias = -0.0015;
    this.scene.add(moon);

    this.flashlight = new THREE.SpotLight(0xfff2d0, 3.5, 55, Math.PI / 6, 0.4, 1.2);
    this.flashlight.castShadow = false;
    this.scene.add(this.flashlight);
    this.scene.add(this.flashlight.target);

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  /* ---------------- ARENA ---------------- */
  _buildArena() {
    // Ground
    const groundGeo = new THREE.CircleGeometry(ARENA_RADIUS + 5, 64);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x353229, roughness: 1 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Cracked patches for visual interest
    for (let i = 0; i < 40; i++) {
      const r = rand(2, ARENA_RADIUS);
      const a = rand(0, Math.PI * 2);
      const patch = new THREE.Mesh(
        new THREE.CircleGeometry(rand(1, 3), 8),
        new THREE.MeshStandardMaterial({ color: 0x2a271f, roughness: 1 })
      );
      patch.rotation.x = -Math.PI / 2;
      patch.position.set(Math.cos(a) * r, 0.01, Math.sin(a) * r);
      patch.receiveShadow = true;
      this.scene.add(patch);
    }

    // Perimeter fence (visual + collision ring handled by ARENA_RADIUS clamp)
    const fenceMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.8, metalness: 0.3 });
    const postCount = 48;
    for (let i = 0; i < postCount; i++) {
      const a = (i / postCount) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3, 0.3), fenceMat);
      post.position.set(Math.cos(a) * ARENA_RADIUS, 1.5, Math.sin(a) * ARENA_RADIUS);
      post.castShadow = true;
      this.scene.add(post);
    }

    // Obstacles: crates, cars, low walls, buildings
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x6b5433, roughness: 0.9 });
    const carMat = new THREE.MeshStandardMaterial({ color: 0x7a1f1f, roughness: 0.5, metalness: 0.4 });
    const buildingMat = new THREE.MeshStandardMaterial({ color: 0x3a3a40, roughness: 0.95 });

    const placeObstacle = (x, z, radius) => {
      this.obstacles.push({ x, z, radius });
    };

    // A few buildings around the edges for atmosphere + cover
    const buildingSpots = 6;
    for (let i = 0; i < buildingSpots; i++) {
      const a = (i / buildingSpots) * Math.PI * 2 + rand(-0.2, 0.2);
      const r = ARENA_RADIUS - rand(4, 9);
      const w = rand(6, 10), d = rand(6, 10), h = rand(6, 12);
      const building = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), buildingMat);
      building.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      building.castShadow = true;
      building.receiveShadow = true;
      this.scene.add(building);
      placeObstacle(building.position.x, building.position.z, Math.max(w, d) / 2 + 0.3);

      // a couple lit windows
      const winMat = new THREE.MeshBasicMaterial({ color: 0xffcc66 });
      for (let w2 = 0; w2 < 3; w2++) {
        if (Math.random() > 0.5) continue;
        const win = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.3), winMat);
        win.position.set(
          building.position.x + rand(-w / 2 + 1, w / 2 - 1),
          rand(2, h - 1),
          building.position.z + d / 2 + 0.01
        );
        this.scene.add(win);
      }
    }

    // Crates scattered
    for (let i = 0; i < 18; i++) {
      const a = rand(0, Math.PI * 2);
      const r = rand(6, ARENA_RADIUS - 6);
      const size = rand(1, 1.8);
      const crate = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), crateMat);
      crate.position.set(Math.cos(a) * r, size / 2, Math.sin(a) * r);
      crate.rotation.y = rand(0, Math.PI);
      crate.castShadow = true;
      crate.receiveShadow = true;
      this.scene.add(crate);
      placeObstacle(crate.position.x, crate.position.z, size * 0.62);
    }

    // Abandoned cars
    for (let i = 0; i < 8; i++) {
      const a = rand(0, Math.PI * 2);
      const r = rand(8, ARENA_RADIUS - 8);
      const car = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.2, 1.9), carMat);
      body.position.y = 0.8;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 1.7), carMat);
      cabin.position.set(-0.2, 1.55, 0);
      car.add(body, cabin);
      car.children.forEach(c => { c.castShadow = true; c.receiveShadow = true; });
      car.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      car.rotation.y = rand(0, Math.PI * 2);
      this.scene.add(car);
      placeObstacle(car.position.x, car.position.z, 2.4);
    }

    // Central watchtower-ish structure (visual landmark, small footprint)
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x50412c, roughness: 0.9 });
    const towerLeg = (x, z) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6, 0.4), towerMat);
      leg.position.set(x, 3, z);
      leg.castShadow = true;
      this.scene.add(leg);
    };
    [[-2, -2], [2, -2], [-2, 2], [2, 2]].forEach(([x, z]) => towerLeg(x, z));
    const towerTop = new THREE.Mesh(new THREE.BoxGeometry(5, 0.4, 5), towerMat);
    towerTop.position.set(0, 6.2, 0);
    towerTop.castShadow = true;
    this.scene.add(towerTop);
    placeObstacle(0, 0, 3.2);

    // Perimeter collision ring is enforced separately via ARENA_RADIUS clamp.
    this.groundY = 0;
  }

  /* ---------------- PLAYER ---------------- */
  _initPlayer() {
    this.controls = new PointerLockControls(this.camera, document.body);
    this.scene.add(this.controls.getObject());
    this.controls.getObject().position.set(0, PLAYER_HEIGHT, 12);

    this.velocity = new THREE.Vector3();
    this.onGround = true;
    this.baseY = PLAYER_HEIGHT;

    this.health = 100;
    this.stamina = 100;
    this.isSprinting = false;

    // Weapon setup
    this.weapon = {
      name: 'ASSAULT RIFLE',
      magSize: 30,
      mag: 30,
      reserve: 90,
      fireRate: 0.11, // seconds between shots
      reloadTime: 1.6,
      damage: 34,
      range: 100,
    };
    this.lastShotTime = -999;
    this.isReloading = false;
    this.reloadEndTime = 0;

    // Gun model attached to camera
    this.gunGroup = new THREE.Group();
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.4, metalness: 0.6 });
    const gunBody = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.55), gunMat);
    const gunStock = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.25), gunMat);
    gunStock.position.set(0, -0.02, 0.32);
    const gunGrip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.2, 0.08), gunMat);
    gunGrip.position.set(0, -0.13, 0.12);
    const gunBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 8), gunMat);
    gunBarrel.rotation.x = Math.PI / 2;
    gunBarrel.position.set(0, 0.02, -0.42);
    this.gunGroup.add(gunBody, gunStock, gunGrip, gunBarrel);
    this.gunGroup.position.set(0.28, -0.28, -0.55);
    this.camera.add(this.gunGroup);

    // Muzzle flash light
    this.muzzleFlash = new THREE.PointLight(0xffaa33, 0, 8);
    this.muzzleFlash.position.set(0, 0.02, -0.6);
    this.gunGroup.add(this.muzzleFlash);

    this.raycaster = new THREE.Raycaster();
    this.bobTime = 0;
  }

  /* ---------------- UI / INPUT ---------------- */
  _initUI() {
    this.el = {
      healthFill: document.getElementById('health-fill'),
      staminaFill: document.getElementById('stamina-fill'),
      waveLabel: document.getElementById('wave-label'),
      scoreLabel: document.getElementById('score-label'),
      zombiesLeftLabel: document.getElementById('zombies-left-label'),
      ammoLabel: document.getElementById('ammo-label'),
      weaponLabel: document.getElementById('weapon-label'),
      banner: document.getElementById('banner'),
      toast: document.getElementById('pickup-toast'),
      vignette: document.getElementById('damage-vignette'),
      startScreen: document.getElementById('start-screen'),
      pauseScreen: document.getElementById('pause-screen'),
      gameoverScreen: document.getElementById('gameover-screen'),
      finalWave: document.getElementById('final-wave'),
      finalKills: document.getElementById('final-kills'),
      finalScore: document.getElementById('final-score'),
    };
    this.el.weaponLabel.textContent = this.weapon?.name || 'ASSAULT RIFLE';

    document.getElementById('start-btn').addEventListener('click', () => this.startGame());
    document.getElementById('resume-btn').addEventListener('click', () => this.controls.lock());
    document.getElementById('restart-btn').addEventListener('click', () => location.reload());
  }

  _initInput() {
    document.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (e.code === 'KeyR') this._tryReload();
    });
    document.addEventListener('keyup', (e) => { this.keys[e.code] = false; });

    document.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.state === 'playing') this.mouseDown = true;
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });

    this.controls.addEventListener('lock', () => {
      if (this.state === 'paused') this.state = 'playing';
      this.el.pauseScreen.classList.add('hidden');
    });
    this.controls.addEventListener('unlock', () => {
      if (this.state === 'playing') {
        this.state = 'paused';
        this.el.pauseScreen.classList.remove('hidden');
      }
    });
  }

  startGame() {
    sfx.ensure();
    this.el.startScreen.classList.add('hidden');
    this.state = 'playing';
    this.controls.lock();
    this.startWave();
  }

  /* ---------------- WAVES ---------------- */
  startWave() {
    this.wave++;
    const count = 4 + Math.floor(this.wave * 2.2);
    const speedMult = 1 + (this.wave - 1) * 0.06;
    const hpMult = 1 + (this.wave - 1) * 0.16;

    this._showBanner(`WAVE ${this.wave}`);
    sfx.waveStart();

    this.zombiesToSpawn = count;
    this.zombieSpawnSpeedMult = speedMult;
    this.zombieSpawnHpMult = hpMult;
    this.spawnTimer = 0;
    this.spawningActive = true;
  }

  _spawnZombie(speedMult, hpMult) {
    const playerPos = this.controls.getObject().position;
    let x, z, tries = 0;
    do {
      const a = rand(0, Math.PI * 2);
      const r = ARENA_RADIUS - rand(1, 4);
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
      tries++;
    } while (dist2D(x, z, playerPos.x, playerPos.z) < 18 && tries < 12);

    const zombie = new Zombie(x, z, speedMult, hpMult);
    this.scene.add(zombie.mesh);
    this.zombies.push(zombie);
  }

  /* ---------------- SHOOTING ---------------- */
  _tryShoot() {
    const now = this.clock.elapsedTime;
    if (this.isReloading) return;
    if (this.weapon.mag <= 0) {
      if (now - this.lastShotTime > 0.25) { sfx.empty(); this.lastShotTime = now; }
      return;
    }
    if (now - this.lastShotTime < this.weapon.fireRate) return;
    this.lastShotTime = now;
    this.weapon.mag--;
    this._updateAmmoUI();
    sfx.shot();
    this._muzzleFlashFx();
    this._recoilKick();

    // Raycast from camera center
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    // slight spread
    const spread = 0.006;
    this.raycaster.ray.direction.x += rand(-spread, spread);
    this.raycaster.ray.direction.y += rand(-spread, spread);

    const meshes = this.zombies.filter(z => !z.dead).map(z => z.hitbox);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      const hit = hits[0];
      if (hit.distance <= this.weapon.range) {
        const zombie = hit.object.userData.zombie;
        this._spawnBlood(hit.point);
        zombie.takeDamage(this.weapon.damage, this);
      }
    }
  }

  _tryReload() {
    if (this.state !== 'playing') return;
    if (this.isReloading) return;
    if (this.weapon.mag === this.weapon.magSize) return;
    if (this.weapon.reserve <= 0) return;
    this.isReloading = true;
    this.reloadEndTime = this.clock.elapsedTime + this.weapon.reloadTime;
    sfx.reload();
  }

  _finishReload() {
    const needed = this.weapon.magSize - this.weapon.mag;
    const take = Math.min(needed, this.weapon.reserve);
    this.weapon.mag += take;
    this.weapon.reserve -= take;
    this.isReloading = false;
    this._updateAmmoUI();
  }

  _muzzleFlashFx() {
    this.muzzleFlash.intensity = 4;
    setTimeout(() => { this.muzzleFlash.intensity = 0; }, 45);
  }

  _recoilKick() {
    this.gunGroup.position.z += 0.06;
    this.recoilRot = (this.recoilRot || 0) + 0.02;
  }

  _spawnBlood(point) {
    const geo = new THREE.BufferGeometry();
    const n = 10;
    const positions = new Float32Array(n * 3);
    const velocities = [];
    for (let i = 0; i < n; i++) {
      positions[i * 3] = point.x;
      positions[i * 3 + 1] = point.y;
      positions[i * 3 + 2] = point.z;
      velocities.push(new THREE.Vector3(rand(-2, 2), rand(1, 3), rand(-2, 2)));
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({ color: 0x8a0f0f, size: 0.12 });
    const points = new THREE.Points(geo, mat);
    this.scene.add(points);
    this.bloodParticles.push({ points, velocities, life: 0.6, age: 0 });
  }

  /* ---------------- PICKUPS ---------------- */
  _maybeSpawnPickup(dt) {
    this.pickupTimer = (this.pickupTimer || 0) - dt;
    if (this.pickupTimer <= 0) {
      this.pickupTimer = rand(9, 16);
      if (this.pickups.length < 6) {
        const type = Math.random() > 0.5 ? 'ammo' : 'medkit';
        const a = rand(0, Math.PI * 2);
        const r = rand(4, ARENA_RADIUS - 6);
        const pickup = new Pickup(type, Math.cos(a) * r, Math.sin(a) * r);
        this.scene.add(pickup.mesh);
        this.pickups.push(pickup);
      }
    }
  }

  _checkPickupCollisions() {
    const p = this.controls.getObject().position;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      if (dist2D(p.x, p.z, pk.x, pk.z) < 1.2) {
        if (pk.type === 'ammo') {
          this.weapon.reserve += 60;
          this._toast('+60 AMMO');
        } else {
          this.health = Math.min(100, this.health + 35);
          this._toast('+35 HEALTH');
        }
        sfx.pickup();
        this.scene.remove(pk.mesh);
        this.pickups.splice(i, 1);
        this._updateAmmoUI();
        this._updateHealthUI();
      }
    }
  }

  /* ---------------- COLLISION HELPERS ---------------- */
  _resolveCircleCollisions(pos, radius) {
    for (const obs of this.obstacles) {
      const dx = pos.x - obs.x;
      const dz = pos.z - obs.z;
      const d = Math.hypot(dx, dz);
      const minDist = obs.radius + radius;
      if (d < minDist && d > 0.0001) {
        const push = (minDist - d);
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      }
    }
    // arena boundary
    const distFromCenter = Math.hypot(pos.x, pos.z);
    if (distFromCenter > ARENA_RADIUS - radius) {
      const scale = (ARENA_RADIUS - radius) / distFromCenter;
      pos.x *= scale;
      pos.z *= scale;
    }
  }

  /* ---------------- UI HELPERS ---------------- */
  _updateHealthUI() {
    this.el.healthFill.style.width = `${Math.max(0, this.health)}%`;
    if (this.health < 30) this.el.vignette.classList.add('lowhealth');
    else this.el.vignette.classList.remove('lowhealth');
  }
  _updateStaminaUI() {
    this.el.staminaFill.style.width = `${Math.max(0, this.stamina)}%`;
  }
  _updateAmmoUI() {
    this.el.ammoLabel.textContent = this.isReloading ? 'RELOADING...' : `${this.weapon.mag} / ${this.weapon.reserve}`;
  }
  _updateWaveUI() {
    this.el.waveLabel.textContent = `WAVE ${this.wave}`;
    this.el.scoreLabel.textContent = `SCORE ${this.score}`;
    const alive = this.zombies.filter(z => !z.dead).length + Math.max(0, this.zombiesToSpawn || 0);
    this.el.zombiesLeftLabel.textContent = `ZOMBIES: ${alive}`;
  }
  _showBanner(text) {
    this.el.banner.textContent = text;
    this.el.banner.classList.remove('show');
    void this.el.banner.offsetWidth;
    this.el.banner.classList.add('show');
  }
  _toast(text) {
    this.el.toast.textContent = text;
    this.el.toast.classList.remove('show');
    void this.el.toast.offsetWidth;
    this.el.toast.classList.add('show');
  }
  _flashDamage() {
    this.el.vignette.classList.add('hit');
    setTimeout(() => this.el.vignette.classList.remove('hit'), 220);
  }

  onZombieKilled(zombie) {
    this.kills++;
    this.score += 100 + this.wave * 5;
    this._updateWaveUI();
  }

  playerTakeDamage(amount) {
    if (this.state !== 'playing') return;
    this.health -= amount;
    this._flashDamage();
    sfx.playerHurt();
    this._updateHealthUI();
    if (this.health <= 0) this._gameOver();
  }

  _gameOver() {
    this.state = 'gameover';
    this.controls.unlock();
    sfx.gameOver();
    this.el.finalWave.textContent = this.wave;
    this.el.finalKills.textContent = this.kills;
    this.el.finalScore.textContent = this.score;
    this.el.gameoverScreen.classList.remove('hidden');
  }

  /* ---------------- MAIN LOOP ---------------- */
  _animate() {
    requestAnimationFrame(this._animate);
    const dt = Math.min(this.clock.getDelta(), 0.1);

    if (this.state === 'playing') {
      this._updatePlayer(dt);
      this._updateWeapon(dt);
      this._updateZombies(dt);
      this._updateSpawning(dt);
      this._maybeSpawnPickup(dt);
      this._checkPickupCollisions();
      this._updateParticles(dt);
      this._updateWaveUI();
      this._checkWaveComplete();
    }

    this.renderer.render(this.scene, this.camera);
  }

  _checkWaveComplete() {
    if (!this.spawningActive && this.zombiesToSpawn <= 0) {
      const aliveCount = this.zombies.filter(z => !z.dead).length;
      if (aliveCount === 0) {
        this._showBanner(`WAVE ${this.wave} CLEARED`);
        setTimeout(() => { if (this.state === 'playing') this.startWave(); }, 2800);
        this.spawningActive = true; // prevent repeated trigger while waiting
        this.zombiesToSpawn = -1; // sentinel until startWave resets
      }
    }
  }

  _updateSpawning(dt) {
    if (this.zombiesToSpawn > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = rand(0.5, 1.4);
        this._spawnZombie(this.zombieSpawnSpeedMult, this.zombieSpawnHpMult);
        this.zombiesToSpawn--;
        if (this.zombiesToSpawn <= 0) this.spawningActive = false;
      }
    }
  }

  _updatePlayer(dt) {
    const obj = this.controls.getObject();

    // Sprint / stamina
    this.isSprinting = this.keys['ShiftLeft'] && this.stamina > 0 && (this.keys['KeyW'] || this.keys['KeyA'] || this.keys['KeyS'] || this.keys['KeyD']);
    if (this.isSprinting) {
      this.stamina = Math.max(0, this.stamina - dt * 22);
    } else {
      this.stamina = Math.min(100, this.stamina + dt * 12);
    }
    this._updateStaminaUI();

    const speed = this.isSprinting ? SPRINT_SPEED : WALK_SPEED;

    let moveX = 0, moveZ = 0;
    if (this.keys['KeyW']) moveZ += 1;
    if (this.keys['KeyS']) moveZ -= 1;
    if (this.keys['KeyA']) moveX -= 1;
    if (this.keys['KeyD']) moveX += 1;
    const moving = moveX !== 0 || moveZ !== 0;
    if (moving) {
      const len = Math.hypot(moveX, moveZ);
      moveX /= len; moveZ /= len;
    }

    // desired horizontal velocity in world space using camera-forward/right flattened
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0; forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0));

    const desired = new THREE.Vector3()
      .addScaledVector(forward, moveZ)
      .addScaledVector(right, moveX);
    if (desired.lengthSq() > 0) desired.normalize().multiplyScalar(speed);

    // accelerate towards desired horizontal velocity
    const horizVel = new THREE.Vector3(this.velocity.x, 0, this.velocity.z);
    const diff = desired.clone().sub(horizVel);
    const accel = moving ? ACCEL : DAMP * 3;
    const maxStep = accel * dt;
    if (diff.length() > maxStep) diff.setLength(maxStep);
    horizVel.add(diff);
    this.velocity.x = horizVel.x;
    this.velocity.z = horizVel.z;

    // gravity + jump
    if (this.onGround && this.keys['Space']) {
      this.velocity.y = JUMP_SPEED;
      this.onGround = false;
    }
    this.velocity.y += GRAVITY * dt;

    // integrate
    const pos = obj.position;
    pos.x += this.velocity.x * dt;
    pos.z += this.velocity.z * dt;

    this.baseY += this.velocity.y * dt;
    if (this.baseY <= PLAYER_HEIGHT) {
      this.baseY = PLAYER_HEIGHT;
      this.velocity.y = 0;
      this.onGround = true;
    }

    // collisions (x/z only)
    this._resolveCircleCollisions(pos, PLAYER_RADIUS);

    // view bob (camera itself is the controls object, so bob rides on top of baseY)
    if (moving && this.onGround) {
      this.bobTime += dt * (this.isSprinting ? 14 : 9);
    }
    const bobY = moving && this.onGround ? Math.sin(this.bobTime) * 0.045 : 0;
    pos.y = this.baseY + bobY;

    // flashlight follows camera
    const camWorldPos = new THREE.Vector3();
    this.camera.getWorldPosition(camWorldPos);
    const camDir = new THREE.Vector3();
    this.camera.getWorldDirection(camDir);
    this.flashlight.position.copy(camWorldPos);
    this.flashlight.target.position.copy(camWorldPos.clone().add(camDir.multiplyScalar(10)));

    // gun recoil recovery
    this.gunGroup.position.z += (-0.55 - this.gunGroup.position.z) * Math.min(1, dt * 8);
    if (this.recoilRot) {
      this.gunGroup.rotation.x += (0 - this.gunGroup.rotation.x) * Math.min(1, dt * 10);
      this.recoilRot *= 0.9;
    }
    // subtle gun bob
    this.gunGroup.position.x = 0.28 + (moving && this.onGround ? Math.sin(this.bobTime * 0.5) * 0.01 : 0);
    this.gunGroup.position.y = -0.28 + (moving && this.onGround ? Math.abs(Math.sin(this.bobTime)) * 0.015 : 0);
  }

  _updateWeapon(dt) {
    if (this.isReloading && this.clock.elapsedTime >= this.reloadEndTime) {
      this._finishReload();
    }
    if (this.mouseDown && this.controls.isLocked) {
      this._tryShoot();
    }
  }

  _updateZombies(dt) {
    const playerPos = this.controls.getObject().position;
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      z.update(dt, playerPos, this.obstacles, this);
      if (z.readyToRemove) {
        this.scene.remove(z.mesh);
        this.zombies.splice(i, 1);
      }
    }
  }

  _updateParticles(dt) {
    for (let i = this.bloodParticles.length - 1; i >= 0; i--) {
      const bp = this.bloodParticles[i];
      bp.age += dt;
      const positions = bp.points.geometry.attributes.position;
      for (let j = 0; j < bp.velocities.length; j++) {
        const v = bp.velocities[j];
        v.y += GRAVITY * dt * 0.5;
        positions.array[j * 3] += v.x * dt;
        positions.array[j * 3 + 1] += v.y * dt;
        positions.array[j * 3 + 2] += v.z * dt;
      }
      positions.needsUpdate = true;
      bp.points.material.opacity = Math.max(0, 1 - bp.age / bp.life);
      bp.points.material.transparent = true;
      if (bp.age >= bp.life) {
        this.scene.remove(bp.points);
        this.bloodParticles.splice(i, 1);
      }
    }
  }
}

/* ======================================================================
   ZOMBIE
====================================================================== */
class Zombie {
  constructor(x, z, speedMult, hpMult) {
    this.speed = rand(1.6, 2.4) * speedMult;
    this.maxHp = Math.round(70 * hpMult);
    this.hp = this.maxHp;
    this.damage = rand(6, 10);
    this.attackCooldown = 1.0;
    this.attackTimer = 0;
    this.dead = false;
    this.readyToRemove = false;
    this.deathAge = 0;
    this.hue = rand(0.22, 0.32);

    this._buildMesh(x, z);
    this.walkPhase = rand(0, Math.PI * 2);
  }

  _buildMesh(x, z) {
    const group = new THREE.Group();
    const skinColor = new THREE.Color().setHSL(this.hue, 0.35, rand(0.25, 0.38));
    const clothColor = new THREE.Color().setHSL(rand(0, 1), 0.2, 0.2);
    const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 1 });
    const clothMat = new THREE.MeshStandardMaterial({ color: clothColor, roughness: 1 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.3), clothMat);
    torso.position.y = 1.1;
    torso.castShadow = true;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), skinMat);
    head.position.y = 1.6;
    head.castShadow = true;

    // Legs: geometry pivot moved to the top (hip) so rotation.x swings like a hinge.
    const legGeoL = new THREE.BoxGeometry(0.18, 0.75, 0.2);
    legGeoL.translate(0, -0.375, 0);
    const legGeoR = legGeoL.clone();
    this.leftLeg = new THREE.Mesh(legGeoL, clothMat);
    this.leftLeg.position.set(-0.14, 0.75, 0);
    this.rightLeg = new THREE.Mesh(legGeoR, clothMat);
    this.rightLeg.position.set(0.14, 0.75, 0);
    this.leftLeg.castShadow = true;
    this.rightLeg.castShadow = true;

    // Arms: pivot at shoulder for the same hinge behavior.
    const armGeoL = new THREE.BoxGeometry(0.15, 0.65, 0.15);
    armGeoL.translate(0, -0.325, 0);
    const armGeoR = armGeoL.clone();
    this.leftArm = new THREE.Mesh(armGeoL, skinMat);
    this.leftArm.position.set(-0.34, 1.42, 0);
    this.rightArm = new THREE.Mesh(armGeoR, skinMat);
    this.rightArm.position.set(0.34, 1.42, 0);
    this.leftArm.rotation.x = -0.3;
    this.rightArm.rotation.x = -0.3;
    this.leftArm.castShadow = true;
    this.rightArm.castShadow = true;

    group.add(torso, head, this.leftLeg, this.rightLeg, this.leftArm, this.rightArm);
    group.position.set(x, 0, z);
    this.mesh = group;
    this.head = head;
    this.torso = torso;

    // invisible larger hitbox for easier raycasting
    const hitboxMat = new THREE.MeshBasicMaterial({ visible: false });
    this.hitbox = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.9, 0.7), hitboxMat);
    this.hitbox.position.y = 0.95;
    this.hitbox.userData.zombie = this;
    group.add(this.hitbox);
  }

  takeDamage(amount, game) {
    if (this.dead) return;
    this.hp -= amount;
    sfx.zombieHit();
    if (this.hp <= 0) {
      this._die(game);
    } else {
      // flash red briefly
      this.torso.material.emissive = new THREE.Color(0x440000);
      setTimeout(() => { if (this.torso.material) this.torso.material.emissive = new THREE.Color(0x000000); }, 100);
    }
  }

  _die(game) {
    this.dead = true;
    sfx.zombieDeath();
    game.onZombieKilled(this);
  }

  update(dt, playerPos, obstacles, game) {
    if (this.dead) {
      this.deathAge += dt;
      this.mesh.scale.y = Math.max(0.05, 1 - this.deathAge * 1.5);
      this.mesh.position.y = 0;
      this.mesh.rotation.z += dt * 0.5;
      if (this.deathAge > 1.2) this.readyToRemove = true;
      return;
    }

    const dx = playerPos.x - this.mesh.position.x;
    const dz = playerPos.z - this.mesh.position.z;
    const d = Math.hypot(dx, dz);

    const attackRange = 1.5;
    if (d > attackRange) {
      const dirX = dx / d, dirZ = dz / d;
      const moveX = this.mesh.position.x + dirX * this.speed * dt;
      const moveZ = this.mesh.position.z + dirZ * this.speed * dt;
      this.mesh.position.x = moveX;
      this.mesh.position.z = moveZ;

      // face movement direction
      this.mesh.rotation.y = Math.atan2(dirX, dirZ);

      // simple obstacle push-out (reuses circle resolution)
      for (const obs of obstacles) {
        const odx = this.mesh.position.x - obs.x;
        const odz = this.mesh.position.z - obs.z;
        const od = Math.hypot(odx, odz);
        const minDist = obs.radius + 0.4;
        if (od < minDist && od > 0.0001) {
          this.mesh.position.x += (odx / od) * (minDist - od);
          this.mesh.position.z += (odz / od) * (minDist - od);
        }
      }

      // walk animation
      this.walkPhase += dt * this.speed * 3.5;
      const swing = Math.sin(this.walkPhase) * 0.5;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -0.3 - swing * 0.6;
      this.rightArm.rotation.x = -0.3 + swing * 0.6;

      // occasional groan
      this.groanTimer = (this.groanTimer || rand(2, 5)) - dt;
      if (this.groanTimer <= 0 && d < 30) {
        this.groanTimer = rand(3, 7);
        if (Math.random() < 0.4) sfx.zombieGroan();
      }
    } else {
      // attack
      this.mesh.rotation.y = Math.atan2(dx, dz);
      this.attackTimer -= dt;
      if (this.attackTimer <= 0) {
        this.attackTimer = this.attackCooldown;
        game.playerTakeDamage(this.damage);
        // lunge animation
        this.torso.position.z = 0.15;
        setTimeout(() => { if (this.torso) this.torso.position.z = 0; }, 150);
      }
    }
  }
}

/* ======================================================================
   PICKUP
====================================================================== */
class Pickup {
  constructor(type, x, z) {
    this.type = type;
    this.x = x;
    this.z = z;
    const color = type === 'ammo' ? 0xd4a017 : 0x22b04a;
    const geo = type === 'ammo' ? new THREE.BoxGeometry(0.4, 0.25, 0.6) : new THREE.BoxGeometry(0.45, 0.3, 0.45);
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5 });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.set(x, 0.6, z);
    this.mesh.castShadow = true;

    const light = new THREE.PointLight(color, 1.2, 4);
    light.position.set(0, 0.3, 0);
    this.mesh.add(light);

    this.spinSpeed = 1.5;
    this._tick = () => {
      this.mesh.rotation.y += 0.02;
      this.mesh.position.y = 0.6 + Math.sin(performance.now() * 0.002) * 0.1;
      requestAnimationFrame(this._tick);
    };
    requestAnimationFrame(this._tick);
  }
}

/* ======================================================================
   BOOT
====================================================================== */
new Game();
