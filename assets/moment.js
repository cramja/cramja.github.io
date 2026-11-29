// Gravity particle simulator
// Cartesian Velocity Verlet integrator with symmetric pairwise gravity,
// Bounce/Merge collisions, Wall/Wrap/Open bounds, camera zoom + auto-centering,
// orbital trails, presets (Random, Accretion Disk, Solar System),
// and Gravity Well / Slingshot Launch pointer tools.

var gEnv = {
  canvas: document.getElementById("mycanvas"),
  ctx: document.getElementById("mycanvas").getContext("2d"),
  xlim: 0,
  ylim: 0,

  kGravity: 150,
  kDrag: 0.06,
  kMaxVelocity: 260,
  kParticleCount: 60,
  kMaxTrail: 95,
  kLaunchMass: 14,
  kLaunchScale: 0.22,
  timeScale: 1.0,

  particles: [],
  sinks: [],

  kEnableGrav: true,
  kEnableDrag: false,
  collisionMode: "bounce", // "bounce" | "merge"
  boundsMode: "open",      // "wall" | "wrap" | "open"
  pointerMode: "well",     // "well" | "launch"
  preset: "random",        // "random" | "accretion" | "solar"
  showTrails: true,
  visitorRate: 0,          // 0..10 (average visitorRate / 10 visitors per second at 1x speed)
  visitorTimer: 0,
  kMaxParticles: 110,

  paused: false
};

gEnv.xlim = gEnv.canvas.width;
gEnv.ylim = gEnv.canvas.height;

var gCamera = {
  x: gEnv.xlim / 2,
  y: gEnv.ylim / 2,
  zoom: 1.0,
  minZoom: 0.2,
  maxZoom: 3.0
};

var gClock = {
  lastMs: null
};

function radiusFromMass(mass) {
  return Math.min(Math.max(3.5, Math.sqrt(mass) * 1.9), 34);
}

function colorFromMass(mass) {
  if (mass < 80) {
    return "#427A82";
  }
  if (mass < 180) {
    return "#7b8f68";
  }
  if (mass < 320) {
    return "#c9923b";
  }
  return "#d96b27";
}

function wrapCoord(val, size) {
  var m = val % size;
  return m < 0 ? m + size : m;
}

function axisDelta(a, b, size) {
  var d = b - a;
  if (gEnv.boundsMode === "wrap") {
    var half = size * 0.5;
    if (d > half) {
      d -= size;
    } else if (d < -half) {
      d += size;
    }
  }
  return d;
}

function screenToWorld(sx, sy) {
  return {
    x: (sx - gEnv.xlim * 0.5) / gCamera.zoom + gCamera.x,
    y: (sy - gEnv.ylim * 0.5) / gCamera.zoom + gCamera.y
  };
}

function worldToScreen(wx, wy) {
  return {
    x: (wx - gCamera.x) * gCamera.zoom + gEnv.xlim * 0.5,
    y: (wy - gCamera.y) * gCamera.zoom + gEnv.ylim * 0.5
  };
}

function Particle(x, y, mass, vx, vy, customColor) {
  this.x = x;
  this.y = y;
  this.mass = Math.max(1, mass);
  this.vx = vx;
  this.vy = vy;
  this.ax = 0;
  this.ay = 0;
  this.radius = radiusFromMass(this.mass);
  this.color = customColor || colorFromMass(this.mass);
  this.trail = [];
}

Particle.prototype.recordTrail = function() {
  if (!gEnv.showTrails) {
    return;
  }
  var len = this.trail.length;
  if (len > 0) {
    var last = this.trail[len - 1];
    var dx = axisDelta(last.x, this.x, gEnv.xlim);
    var dy = axisDelta(last.y, this.y, gEnv.ylim);
    if (dx * dx + dy * dy < 2.25) {
      return;
    }
  }
  this.trail.push({ x: this.x, y: this.y });
  if (this.trail.length > gEnv.kMaxTrail) {
    this.trail.shift();
  }
};

Particle.prototype.drawTrail = function() {
  var trail = this.trail;
  var len = trail.length;
  if (len < 2) {
    return;
  }

  var ctx = gEnv.ctx;
  var wrapJumpX = gEnv.xlim * 0.4;
  var wrapJumpY = gEnv.ylim * 0.4;
  var isWrap = gEnv.boundsMode === "wrap";

  ctx.save();
  ctx.strokeStyle = this.color;
  ctx.lineWidth = Math.max(1, 1.5 / gCamera.zoom);
  ctx.lineCap = "round";

  var bands = 5;
  for (var b = 0; b < bands; b++) {
    var startIdx = Math.floor((b / bands) * (len - 1));
    var endIdx = Math.floor(((b + 1) / bands) * (len - 1));
    if (endIdx <= startIdx) {
      continue;
    }

    ctx.globalAlpha = 0.08 + (b / bands) * 0.48;
    ctx.beginPath();
    ctx.moveTo(trail[startIdx].x, trail[startIdx].y);

    for (var i = startIdx + 1; i <= endIdx; i++) {
      var prev = trail[i - 1];
      var curr = trail[i];
      if (isWrap && (Math.abs(curr.x - prev.x) > wrapJumpX || Math.abs(curr.y - prev.y) > wrapJumpY)) {
        ctx.moveTo(curr.x, curr.y);
      } else {
        ctx.lineTo(curr.x, curr.y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
};

Particle.prototype.draw = function() {
  var ctx = gEnv.ctx;
  ctx.beginPath();
  ctx.fillStyle = this.color;
  ctx.strokeStyle = "#1f2933";
  ctx.lineWidth = Math.max(0.75, 1 / gCamera.zoom);
  ctx.arc(this.x, this.y, this.radius, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
};

function Sink(x, y) {
  this.x = x;
  this.y = y;
  this.mass = 120;
  this.radius = 14;
}

Sink.prototype.update = function(dt) {
  var worldPt = screenToWorld(gPointer.screenX, gPointer.screenY);
  this.x = worldPt.x;
  this.y = worldPt.y;

  if (gPointer.initScreenX !== -1 && gPointer.initScreenY !== -1) {
    var dx = gPointer.initScreenX - gPointer.screenX;
    var dy = gPointer.initScreenY - gPointer.screenY;
    if (Math.hypot(dx, dy) < gPointer.kRadiusInit) {
      gPointer.tPressed += dt;
      this.mass = 120 + Math.atan(gPointer.tPressed / 8) * 900;
      this.radius = (14 + Math.atan(gPointer.tPressed / 8) * 34) / gCamera.zoom;
    } else {
      gPointer.initScreenX = -1;
      gPointer.initScreenY = -1;
    }
  }
};

Sink.prototype.draw = function() {
  var ctx = gEnv.ctx;
  var grd = ctx.createRadialGradient(
    this.x, this.y, this.radius * 0.25,
    this.x, this.y, this.radius
  );
  grd.addColorStop(0, "rgba(40, 48, 56, 0.85)");
  grd.addColorStop(1, "rgba(40, 48, 56, 0)");

  ctx.beginPath();
  ctx.arc(this.x, this.y, this.radius, 0, 2 * Math.PI);
  ctx.fillStyle = grd;
  ctx.fill();
};

// Physics: symmetric pairwise gravity (minimum-image in wrap mode) + optional drag
function computeAccelerations() {
  var particles = gEnv.particles;
  var n = particles.length;
  var i, j, p1, p2, dx, dy, distSq, dist, minDist, fOverDist, fx, fy;

  for (i = 0; i < n; i++) {
    particles[i].ax = 0;
    particles[i].ay = 0;
  }

  if (gEnv.kEnableGrav && gEnv.kGravity > 0) {
    var G = gEnv.kGravity;

    for (i = 0; i < n - 1; i++) {
      p1 = particles[i];
      for (j = i + 1; j < n; j++) {
        p2 = particles[j];
        dx = axisDelta(p1.x, p2.x, gEnv.xlim);
        dy = axisDelta(p1.y, p2.y, gEnv.ylim);
        distSq = dx * dx + dy * dy;
        if (distSq < 1e-8) {
          continue;
        }
        dist = Math.sqrt(distSq);
        minDist = p1.radius + p2.radius;

        if (dist >= minDist) {
          fOverDist = (G * p1.mass * p2.mass) / (distSq * dist);
        } else {
          fOverDist = (G * p1.mass * p2.mass) / (minDist * minDist * minDist);
        }

        fx = dx * fOverDist;
        fy = dy * fOverDist;
        p1.ax += fx / p1.mass;
        p1.ay += fy / p1.mass;
        p2.ax -= fx / p2.mass;
        p2.ay -= fy / p2.mass;
      }
    }

    for (j = 0; j < gEnv.sinks.length; j++) {
      var sink = gEnv.sinks[j];
      var soft = Math.max(sink.radius, 24);
      var softSq = soft * soft;
      for (i = 0; i < n; i++) {
        p1 = particles[i];
        dx = axisDelta(p1.x, sink.x, gEnv.xlim);
        dy = axisDelta(p1.y, sink.y, gEnv.ylim);
        distSq = dx * dx + dy * dy + softSq;
        var invDist3 = 1 / (distSq * Math.sqrt(distSq));
        var scale = G * sink.mass * invDist3;
        p1.ax += dx * scale;
        p1.ay += dy * scale;
      }
    }
  }

  if (gEnv.kEnableDrag) {
    for (i = 0; i < n; i++) {
      p1 = particles[i];
      var speed = Math.hypot(p1.vx, p1.vy);
      if (speed > 0) {
        var dragFactor = (gEnv.kDrag * speed) / p1.mass;
        p1.ax -= p1.vx * dragFactor;
        p1.ay -= p1.vy * dragFactor;
      }
    }
  }
}

function resolveBounds(p) {
  if (gEnv.boundsMode === "open") {
    return;
  }

  if (gEnv.boundsMode === "wrap") {
    p.x = wrapCoord(p.x, gEnv.xlim);
    p.y = wrapCoord(p.y, gEnv.ylim);
    return;
  }

  if (p.x < p.radius) {
    p.x = p.radius;
    if (p.vx < 0) {
      p.vx = -p.vx;
    }
  } else if (p.x > gEnv.xlim - p.radius) {
    p.x = gEnv.xlim - p.radius;
    if (p.vx > 0) {
      p.vx = -p.vx;
    }
  }

  if (p.y < p.radius) {
    p.y = p.radius;
    if (p.vy < 0) {
      p.vy = -p.vy;
    }
  } else if (p.y > gEnv.ylim - p.radius) {
    p.y = gEnv.ylim - p.radius;
    if (p.vy > 0) {
      p.vy = -p.vy;
    }
  }
}

function clampSpeed(p) {
  var speed = Math.hypot(p.vx, p.vy);
  if (speed > gEnv.kMaxVelocity) {
    var ratio = gEnv.kMaxVelocity / speed;
    p.vx *= ratio;
    p.vy *= ratio;
  }
}

function resolveBounceCollisions() {
  var particles = gEnv.particles;
  var n = particles.length;
  var baseRestitution = 0.86;
  var restingSpeed = 2.5;
  var frictionMu = 0.12;
  var slop = 0.05;
  var correctionPercent = 0.85;
  var iterations = 6;

  for (var iter = 0; iter < iterations; iter++) {
    var hadOverlap = false;

    for (var i = 0; i < n - 1; i++) {
      var p1 = particles[i];
      for (var j = i + 1; j < n; j++) {
        var p2 = particles[j];
        var dx = axisDelta(p1.x, p2.x, gEnv.xlim);
        var dy = axisDelta(p1.y, p2.y, gEnv.ylim);
        var minDist = p1.radius + p2.radius;
        var distSq = dx * dx + dy * dy;

        if (distSq >= minDist * minDist) {
          continue;
        }
        hadOverlap = true;

        var dist = Math.sqrt(distSq);
        var nx, ny;
        if (dist > 1e-6) {
          nx = dx / dist;
          ny = dy / dist;
        } else {
          nx = 1;
          ny = 0;
        }

        var invM1 = 1 / p1.mass;
        var invM2 = 1 / p2.mass;
        var invSum = invM1 + invM2;

        // Positional separation with small slop to avoid numerical heating in packed clumps
        var penetration = Math.max(0, minDist - dist - slop);
        if (penetration > 0) {
          var corr = penetration * correctionPercent;
          p1.x -= nx * corr * (invM1 / invSum);
          p1.y -= ny * corr * (invM1 / invSum);
          p2.x += nx * corr * (invM2 / invSum);
          p2.y += ny * corr * (invM2 / invSum);
        }

        // Inelastic rock-like bounce + resting-contact damping + Coulomb friction
        var rvx = p2.vx - p1.vx;
        var rvy = p2.vy - p1.vy;
        var velAlongNormal = rvx * nx + rvy * ny;
        if (velAlongNormal < 0) {
          var restitution = (-velAlongNormal < restingSpeed) ? 0 : baseRestitution;
          var jn = (-(1 + restitution) * velAlongNormal) / invSum;

          p1.vx -= jn * invM1 * nx;
          p1.vy -= jn * invM1 * ny;
          p2.vx += jn * invM2 * nx;
          p2.vy += jn * invM2 * ny;

          // Tangential contact friction damps internal churn while conserving momentum
          var tx = -ny;
          var ty = nx;
          var velAlongTangent = rvx * tx + rvy * ty;
          var jt = -velAlongTangent / invSum;
          var maxFriction = frictionMu * jn;
          if (jt > maxFriction) {
            jt = maxFriction;
          } else if (jt < -maxFriction) {
            jt = -maxFriction;
          }

          p1.vx -= jt * invM1 * tx;
          p1.vy -= jt * invM1 * ty;
          p2.vx += jt * invM2 * tx;
          p2.vy += jt * invM2 * ty;
        }
      }
    }

    if (!hadOverlap) {
      break;
    }
    for (var k = 0; k < n; k++) {
      resolveBounds(particles[k]);
    }
  }
}

function resolveMergeCollisions() {
  var particles = gEnv.particles;
  var mergedAny = false;
  var mergedThisPass = true;

  while (mergedThisPass) {
    mergedThisPass = false;
    for (var i = 0; i < particles.length - 1; i++) {
      var p1 = particles[i];
      for (var j = i + 1; j < particles.length; j++) {
        var p2 = particles[j];
        var dx = axisDelta(p1.x, p2.x, gEnv.xlim);
        var dy = axisDelta(p1.y, p2.y, gEnv.ylim);
        var minDist = p1.radius + p2.radius;

        if (dx * dx + dy * dy < minDist * minDist) {
          var totalMass = p1.mass + p2.mass;
          var keepP2Trail = p2.mass > p1.mass;

          p1.x = p1.x + dx * (p2.mass / totalMass);
          p1.y = p1.y + dy * (p2.mass / totalMass);
          p1.vx = (p1.vx * p1.mass + p2.vx * p2.mass) / totalMass;
          p1.vy = (p1.vy * p1.mass + p2.vy * p2.mass) / totalMass;
          p1.mass = totalMass;
          p1.radius = radiusFromMass(totalMass);
          p1.color = colorFromMass(totalMass);
          if (keepP2Trail) {
            p1.trail = p2.trail;
          }
          resolveBounds(p1);

          particles.splice(j, 1);
          mergedThisPass = true;
          mergedAny = true;
          break;
        }
      }
      if (mergedThisPass) {
        break;
      }
    }
  }

  return mergedAny;
}

// Bound cluster helper: finds heaviest anchor + mass-weighted CoM of nearby bound bodies
function getBoundCluster() {
  var particles = gEnv.particles;
  if (particles.length === 0) {
    return {
      anchor: null,
      x: gCamera.x,
      y: gCamera.y,
      vx: 0,
      vy: 0,
      mass: 0
    };
  }

  var anchor = particles[0];
  for (var i = 1; i < particles.length; i++) {
    if (particles[i].mass > anchor.mass) {
      anchor = particles[i];
    }
  }

  var clusterRadius = Math.max(gEnv.xlim, gEnv.ylim) * 2.5;
  var clusterRadiusSq = clusterRadius * clusterRadius;
  var sumMass = 0;
  var sumX = 0;
  var sumY = 0;
  var sumVx = 0;
  var sumVy = 0;

  for (var j = 0; j < particles.length; j++) {
    var p = particles[j];
    var dx = p.x - anchor.x;
    var dy = p.y - anchor.y;
    if (dx * dx + dy * dy <= clusterRadiusSq) {
      sumMass += p.mass;
      sumX += p.x * p.mass;
      sumY += p.y * p.mass;
      sumVx += p.vx * p.mass;
      sumVy += p.vy * p.mass;
    }
  }

  if (sumMass <= 0) {
    return {
      anchor: anchor,
      x: anchor.x,
      y: anchor.y,
      vx: anchor.vx,
      vy: anchor.vy,
      mass: anchor.mass
    };
  }

  return {
    anchor: anchor,
    x: sumX / sumMass,
    y: sumY / sumMass,
    vx: sumVx / sumMass,
    vy: sumVy / sumMass,
    mass: sumMass
  };
}

// Prune irrecoverable unbound bodies in Open mode using specific orbital energy
function pruneEscapedBodies() {
  if (gEnv.boundsMode !== "open" || gEnv.particles.length <= 1) {
    return false;
  }

  var cluster = getBoundCluster();
  var baseSpan = Math.max(gEnv.xlim, gEnv.ylim);
  var visibleHalf = (baseSpan * 0.5) / gCamera.zoom;
  var escapeDist = Math.max(baseSpan * 3.5, visibleHalf * 1.5);
  var hardMaxDist = Math.max(baseSpan * 8, visibleHalf * 3);
  var G = gEnv.kEnableGrav ? gEnv.kGravity : 0;
  var removed = false;

  for (var i = gEnv.particles.length - 1; i >= 0; i--) {
    var p = gEnv.particles[i];
    if (p === cluster.anchor || gEnv.particles.length <= 1) {
      continue;
    }

    var dx = p.x - cluster.x;
    var dy = p.y - cluster.y;
    var r = Math.hypot(dx, dy);

    if (r > hardMaxDist) {
      gEnv.particles.splice(i, 1);
      removed = true;
      continue;
    }

    if (r > escapeDist) {
      var rvx = p.vx - cluster.vx;
      var rvy = p.vy - cluster.vy;
      var vRadial = (rvx * dx + rvy * dy) / r;
      if (vRadial > 0) {
        var vSq = rvx * rvx + rvy * rvy;
        // Specific orbital energy: E = 0.5*v^2 - G*(M + m)/r > 0 => hyperbolic escape
        var specificEnergy = 0.5 * vSq - (G * (cluster.mass + p.mass)) / r;
        if (specificEnergy > 0) {
          gEnv.particles.splice(i, 1);
          removed = true;
        }
      }
    }
  }

  return removed;
}

function nextVisitorInterval() {
  if (gEnv.visitorRate <= 0) {
    return Infinity;
  }
  // 10 sim units = 1s at 1x speed; rate=1 => ~10s, rate=10 => ~1s
  var meanSimUnits = 100 / gEnv.visitorRate;
  return meanSimUnits * (0.7 + Math.random() * 0.6);
}

function spawnInterstellarVisitor() {
  if (gEnv.particles.length >= gEnv.kMaxParticles) {
    return;
  }

  var cluster = getBoundCluster();
  var baseSpan = Math.max(gEnv.xlim, gEnv.ylim);
  var visibleHalf = (baseSpan * 0.65) / gCamera.zoom;
  var spawnDist = Math.max(460, Math.min(visibleHalf + 60, 1400));

  var entryAngle = Math.random() * 2 * Math.PI;
  var sx = cluster.x + Math.cos(entryAngle) * spawnDist;
  var sy = cluster.y + Math.sin(entryAngle) * spawnDist;

  // Occasional heavier rogue planet (~15%), otherwise comet/asteroid visitor
  var isRogue = Math.random() < 0.15;
  var mass = isRogue ? (22 + Math.random() * 18) : (5 + Math.random() * 11);

  var inwardX = -Math.cos(entryAngle);
  var inwardY = -Math.sin(entryAngle);
  var perpX = -inwardY;
  var perpY = inwardX;
  var side = Math.random() < 0.5 ? 1 : -1;

  var G = gEnv.kEnableGrav ? gEnv.kGravity : 0;
  var vRad, vTan;

  if (G > 0 && cluster.mass > 0) {
    // Choose a target closest-approach (periapsis) safely outside the central nucleus
    // so gravitational focusing curves the visitor into a flyby or orbit instead of a direct hit.
    var anchorR = cluster.anchor ? cluster.anchor.radius : 20;
    var minPeriapsis = Math.max(anchorR * 2.8, 95);
    var maxPeriapsis = Math.min(spawnDist * 0.65, 340);
    var periapsis = minPeriapsis + Math.random() * Math.max(40, maxPeriapsis - minPeriapsis);

    var mu = G * (cluster.mass + mass);
    var vEsc = Math.sqrt((2 * mu) / spawnDist);
    // Mix of bound eccentric comets (0.72..0.98 * vEsc) and hyperbolic flybys (1.0..1.18 * vEsc)
    var v0 = vEsc * (0.72 + Math.random() * 0.46);

    // Exact Keplerian angular momentum for target periapsis r_p:
    // v_p^2 = v0^2 + 2*mu*(1/r_p - 1/r_0),  v_tan = (r_p * v_p) / r_0
    var vpSq = v0 * v0 + 2 * mu * (1 / periapsis - 1 / spawnDist);
    var vp = Math.sqrt(Math.max(0, vpSq));
    vTan = Math.min((periapsis * vp) / spawnDist, v0 * 0.96);
    vRad = Math.sqrt(Math.max(0, v0 * v0 - vTan * vTan));
  } else {
    var speed = 14 + Math.random() * 12;
    vRad = speed * 0.85;
    vTan = speed * 0.52;
  }

  var vx = cluster.vx + inwardX * vRad + perpX * vTan * side;
  var vy = cluster.vy + inwardY * vRad + perpY * vTan * side;
  var visitor = new Particle(sx, sy, mass, vx, vy, "#7c6bb0");
  gEnv.particles.push(visitor);
  computeAccelerations();
}

function updateVisitors(dt) {
  if (gEnv.boundsMode !== "open" || gEnv.visitorRate <= 0) {
    return;
  }
  gEnv.visitorTimer -= dt;
  if (gEnv.visitorTimer <= 0) {
    spawnInterstellarVisitor();
    gEnv.visitorTimer = nextVisitorInterval();
  }
}

// Camera auto-tracking: smoothly centers on the dense core (down-weighting distant outliers)
function updateCamera() {
  var targetX = gEnv.xlim * 0.5;
  var targetY = gEnv.ylim * 0.5;

  if (gEnv.boundsMode === "open" && gEnv.particles.length > 0) {
    var cluster = getBoundCluster();
    if (cluster.anchor) {
      var ax = cluster.anchor.x;
      var ay = cluster.anchor.y;
      var falloffSq = 320 * 320;
      var wSum = 0;
      var xSum = 0;
      var ySum = 0;
      for (var i = 0; i < gEnv.particles.length; i++) {
        var p = gEnv.particles[i];
        var dx = p.x - ax;
        var dy = p.y - ay;
        var w = p.mass / (1 + (dx * dx + dy * dy) / falloffSq);
        wSum += w;
        xSum += p.x * w;
        ySum += p.y * w;
      }
      if (wSum > 0) {
        targetX = xSum / wSum;
        targetY = ySum / wSum;
      }
    }
  }

  gCamera.x += (targetX - gCamera.x) * 0.08;
  gCamera.y += (targetY - gCamera.y) * 0.08;
}

// Symplectic Velocity Verlet step (adaptive substeps keep orbits stable at high speed)
function stepPhysics(dt) {
  var substeps = Math.min(16, Math.max(2, Math.ceil(dt / 0.08)));
  var h = dt / substeps;
  var particles = gEnv.particles;

  for (var s = 0; s < substeps; s++) {
    var i, p;

    for (i = 0; i < gEnv.sinks.length; i++) {
      gEnv.sinks[i].update(h);
    }

    for (i = 0; i < particles.length; i++) {
      p = particles[i];
      p.vx += 0.5 * p.ax * h;
      p.vy += 0.5 * p.ay * h;
      p.x += p.vx * h;
      p.y += p.vy * h;
      resolveBounds(p);
    }

    computeAccelerations();

    for (i = 0; i < particles.length; i++) {
      p = particles[i];
      p.vx += 0.5 * p.ax * h;
      p.vy += 0.5 * p.ay * h;
      clampSpeed(p);
    }

    if (gEnv.collisionMode === "merge") {
      if (resolveMergeCollisions()) {
        computeAccelerations();
      }
    } else {
      resolveBounceCollisions();
    }

    for (i = 0; i < particles.length; i++) {
      particles[i].recordTrail();
    }
  }

  if (pruneEscapedBodies()) {
    computeAccelerations();
  }
  updateVisitors(dt);
  updateCamera();
}

// Live orbit trajectory preview while aiming a slingshot launch
function getLaunchVelocity() {
  var startW = screenToWorld(gPointer.launchStartX, gPointer.launchStartY);
  var currW = screenToWorld(gPointer.launchCurrX, gPointer.launchCurrY);
  var pullScreen = Math.hypot(
    gPointer.launchStartX - gPointer.launchCurrX,
    gPointer.launchStartY - gPointer.launchCurrY
  );
  if (pullScreen < 4) {
    return { x: startW.x, y: startW.y, vx: 0, vy: 0 };
  }
  var vx = (startW.x - currW.x) * gEnv.kLaunchScale;
  var vy = (startW.y - currW.y) * gEnv.kLaunchScale;
  var speed = Math.hypot(vx, vy);
  if (speed > gEnv.kMaxVelocity) {
    var ratio = gEnv.kMaxVelocity / speed;
    vx *= ratio;
    vy *= ratio;
  }
  return { x: startW.x, y: startW.y, vx: vx, vy: vy };
}

function drawLaunchPreview() {
  if (!gPointer.launching) {
    return;
  }
  var ctx = gEnv.ctx;
  var launch = getLaunchVelocity();
  var currW = screenToWorld(gPointer.launchCurrX, gPointer.launchCurrY);
  var launchR = radiusFromMass(gEnv.kLaunchMass);

  // Predict path against current bodies (static gravity field approximation)
  var px = launch.x;
  var py = launch.y;
  var vx = launch.vx;
  var vy = launch.vy;
  var h = 0.25;
  var steps = 160;
  var G = gEnv.kEnableGrav ? gEnv.kGravity : 0;
  var particles = gEnv.particles;
  var wrapJumpX = gEnv.xlim * 0.4;
  var wrapJumpY = gEnv.ylim * 0.4;
  var isWrap = gEnv.boundsMode === "wrap";

  function accelAt(x, y, curVx, curVy) {
    var ax = 0;
    var ay = 0;
    if (G > 0) {
      for (var i = 0; i < particles.length; i++) {
        var b = particles[i];
        var dx = axisDelta(x, b.x, gEnv.xlim);
        var dy = axisDelta(y, b.y, gEnv.ylim);
        var distSq = dx * dx + dy * dy;
        if (distSq < 1e-6) {
          continue;
        }
        var dist = Math.sqrt(distSq);
        var minDist = launchR + b.radius;
        var scale = dist >= minDist
          ? (G * b.mass) / (distSq * dist)
          : (G * b.mass) / (minDist * minDist * minDist);
        ax += dx * scale;
        ay += dy * scale;
      }
    }
    if (gEnv.kEnableDrag) {
      var sp = Math.hypot(curVx, curVy);
      if (sp > 0) {
        var df = (gEnv.kDrag * sp) / gEnv.kLaunchMass;
        ax -= curVx * df;
        ay -= curVy * df;
      }
    }
    return { ax: ax, ay: ay };
  }

  var a = accelAt(px, py, vx, vy);
  var pts = [{ x: px, y: py }];

  for (var s = 0; s < steps; s++) {
    vx += 0.5 * a.ax * h;
    vy += 0.5 * a.ay * h;
    px += vx * h;
    py += vy * h;

    if (gEnv.boundsMode === "wrap") {
      px = wrapCoord(px, gEnv.xlim);
      py = wrapCoord(py, gEnv.ylim);
    } else if (gEnv.boundsMode === "wall") {
      if (px < launchR) { px = launchR; if (vx < 0) vx = -vx; }
      else if (px > gEnv.xlim - launchR) { px = gEnv.xlim - launchR; if (vx > 0) vx = -vx; }
      if (py < launchR) { py = launchR; if (vy < 0) vy = -vy; }
      else if (py > gEnv.ylim - launchR) { py = gEnv.ylim - launchR; if (vy > 0) vy = -vy; }
    }

    a = accelAt(px, py, vx, vy);
    vx += 0.5 * a.ax * h;
    vy += 0.5 * a.ay * h;
    pts.push({ x: px, y: py });

    // Stop preview if the predicted path hits an existing body
    var hit = false;
    for (var k = 0; k < particles.length; k++) {
      var other = particles[k];
      var ddx = axisDelta(px, other.x, gEnv.xlim);
      var ddy = axisDelta(py, other.y, gEnv.ylim);
      var hitR = launchR + other.radius;
      if (ddx * ddx + ddy * ddy < hitR * hitR) {
        hit = true;
        break;
      }
    }
    if (hit) {
      break;
    }
  }

  // Dotted predicted orbit
  ctx.save();
  ctx.strokeStyle = "#427A82";
  ctx.globalAlpha = 0.7;
  ctx.lineWidth = Math.max(1.2, 1.8 / gCamera.zoom);
  ctx.setLineDash([5 / gCamera.zoom, 5 / gCamera.zoom]);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (var m = 1; m < pts.length; m++) {
    if (isWrap && (Math.abs(pts[m].x - pts[m - 1].x) > wrapJumpX || Math.abs(pts[m].y - pts[m - 1].y) > wrapJumpY)) {
      ctx.moveTo(pts[m].x, pts[m].y);
    } else {
      ctx.lineTo(pts[m].x, pts[m].y);
    }
  }
  ctx.stroke();

  // Slingshot pullback line
  ctx.setLineDash([]);
  ctx.strokeStyle = "#d96b27";
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = Math.max(1.5, 2 / gCamera.zoom);
  ctx.beginPath();
  ctx.moveTo(launch.x, launch.y);
  ctx.lineTo(currW.x, currW.y);
  ctx.stroke();

  // Ghost planet at launch origin
  ctx.beginPath();
  ctx.fillStyle = "rgba(66, 122, 130, 0.75)";
  ctx.strokeStyle = "#1f2933";
  ctx.lineWidth = Math.max(1, 1.2 / gCamera.zoom);
  ctx.arc(launch.x, launch.y, launchR, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawOffscreenIndicators() {
  var ctx = gEnv.ctx;
  var pad = 12;
  var w = gEnv.xlim;
  var h = gEnv.ylim;
  var cx = w * 0.5;
  var cy = h * 0.5;

  for (var i = 0; i < gEnv.particles.length; i++) {
    var p = gEnv.particles[i];
    var sp = worldToScreen(p.x, p.y);
    var rScreen = p.radius * gCamera.zoom;

    if (
      sp.x + rScreen >= 0 &&
      sp.x - rScreen <= w &&
      sp.y + rScreen >= 0 &&
      sp.y - rScreen <= h
    ) {
      continue;
    }

    var dx = sp.x - cx;
    var dy = sp.y - cy;
    var maxX = cx - pad;
    var maxY = cy - pad;
    var scaleX = Math.abs(dx) > 1e-6 ? maxX / Math.abs(dx) : Infinity;
    var scaleY = Math.abs(dy) > 1e-6 ? maxY / Math.abs(dy) : Infinity;
    var scale = Math.min(scaleX, scaleY);

    var ix = cx + dx * scale;
    var iy = cy + dy * scale;
    var angle = Math.atan2(dy, dx);

    ctx.save();
    ctx.translate(ix, iy);
    ctx.rotate(angle);
    ctx.fillStyle = p.color;
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.moveTo(5, 0);
    ctx.lineTo(-4, -3.5);
    ctx.lineTo(-4, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawHud() {
  var ctx = gEnv.ctx;
  var boundsLabel =
    gEnv.boundsMode === "open" ? "Open" :
    gEnv.boundsMode === "wrap" ? "Wrap" : "Wall";
  var toolLabel = gEnv.pointerMode === "launch" ? "Launch" : "Well";
  var text =
    gCamera.zoom.toFixed(2).replace(/\.00$/, ".0") + "× zoom  ·  " +
    formatSpeed(gEnv.timeScale) + " speed  ·  " +
    gEnv.particles.length + " " + (gEnv.particles.length === 1 ? "body" : "bodies") + "  ·  " +
    boundsLabel + "  ·  " + toolLabel;

  ctx.save();
  ctx.font = "12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  var metrics = ctx.measureText(text);
  var boxW = metrics.width + 16;
  var boxH = 24;

  ctx.fillStyle = "rgba(253, 253, 253, 0.85)";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.1)";
  ctx.lineWidth = 1;
  ctx.fillRect(10, 10, boxW, boxH);
  ctx.strokeRect(10, 10, boxW, boxH);

  ctx.fillStyle = "#424242";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 18, 22);
  ctx.restore();
}

function renderEnv() {
  var ctx = gEnv.ctx;
  ctx.clearRect(0, 0, gEnv.xlim, gEnv.ylim);

  ctx.save();
  ctx.translate(gEnv.xlim * 0.5, gEnv.ylim * 0.5);
  ctx.scale(gCamera.zoom, gCamera.zoom);
  ctx.translate(-gCamera.x, -gCamera.y);

  if (gEnv.boundsMode !== "open" && gCamera.zoom < 0.99) {
    ctx.save();
    ctx.strokeStyle = "rgba(108, 108, 108, 0.45)";
    ctx.lineWidth = Math.max(1, 1.5 / gCamera.zoom);
    if (gEnv.boundsMode === "wrap") {
      ctx.setLineDash([8 / gCamera.zoom, 6 / gCamera.zoom]);
    }
    ctx.strokeRect(0, 0, gEnv.xlim, gEnv.ylim);
    ctx.restore();
  }

  if (gEnv.showTrails) {
    for (var t = 0; t < gEnv.particles.length; t++) {
      gEnv.particles[t].drawTrail();
    }
  }

  for (var i = 0; i < gEnv.sinks.length; i++) {
    gEnv.sinks[i].draw();
  }

  for (var j = 0; j < gEnv.particles.length; j++) {
    gEnv.particles[j].draw();
  }

  drawLaunchPreview();
  ctx.restore();

  drawOffscreenIndicators();
  drawHud();
}

// Pointer interaction: single pointer = Gravity Well or Launch Slingshot, two pointers = pinch zoom
var gPointer = {
  kRadiusInit: 14,
  tPressed: 0,
  initScreenX: -1,
  initScreenY: -1,
  screenX: -1,
  screenY: -1,
  sinkPointerId: null,

  launching: false,
  launchPointerId: null,
  launchStartX: 0,
  launchStartY: 0,
  launchCurrX: 0,
  launchCurrY: 0,

  activePointers: new Map(),
  pinchStartDist: 0,
  pinchStartZoom: 1
};

function getCanvasCoords(event) {
  var rect = gEnv.canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (gEnv.canvas.width / rect.width),
    y: (event.clientY - rect.top) * (gEnv.canvas.height / rect.height)
  };
}

function clearSink() {
  gPointer.initScreenX = -1;
  gPointer.initScreenY = -1;
  gPointer.screenX = -1;
  gPointer.screenY = -1;
  gPointer.sinkPointerId = null;
  gEnv.sinks = [];
}

function cancelLaunch() {
  gPointer.launching = false;
  gPointer.launchPointerId = null;
}

function getPinchDistance() {
  var pts = Array.from(gPointer.activePointers.values());
  if (pts.length < 2) {
    return 0;
  }
  return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
}

gPointer.onDown = function(event) {
  event.preventDefault();
  var pt = getCanvasCoords(event);
  gPointer.activePointers.set(event.pointerId, pt);

  if (gEnv.canvas.setPointerCapture) {
    gEnv.canvas.setPointerCapture(event.pointerId);
  }

  if (gPointer.activePointers.size === 1) {
    if (gEnv.pointerMode === "launch") {
      gPointer.launching = true;
      gPointer.launchPointerId = event.pointerId;
      gPointer.launchStartX = pt.x;
      gPointer.launchStartY = pt.y;
      gPointer.launchCurrX = pt.x;
      gPointer.launchCurrY = pt.y;
      if (gEnv.paused) {
        renderEnv();
      }
    } else {
      gPointer.initScreenX = pt.x;
      gPointer.initScreenY = pt.y;
      gPointer.screenX = pt.x;
      gPointer.screenY = pt.y;
      gPointer.tPressed = 0;
      gPointer.sinkPointerId = event.pointerId;

      var worldPt = screenToWorld(pt.x, pt.y);
      gEnv.sinks = [new Sink(worldPt.x, worldPt.y)];
    }
  } else if (gPointer.activePointers.size === 2) {
    clearSink();
    cancelLaunch();
    gPointer.pinchStartDist = getPinchDistance();
    gPointer.pinchStartZoom = gCamera.zoom;
    if (gEnv.paused) {
      renderEnv();
    }
  }
};

gPointer.onMove = function(event) {
  if (!gPointer.activePointers.has(event.pointerId)) {
    return;
  }
  var pt = getCanvasCoords(event);
  gPointer.activePointers.set(event.pointerId, pt);

  if (gPointer.activePointers.size === 2 && gPointer.pinchStartDist > 0) {
    var dist = getPinchDistance();
    setZoom(gPointer.pinchStartZoom * (dist / gPointer.pinchStartDist));
  } else if (gPointer.launching && event.pointerId === gPointer.launchPointerId) {
    gPointer.launchCurrX = pt.x;
    gPointer.launchCurrY = pt.y;
    if (gEnv.paused) {
      renderEnv();
    }
  } else if (event.pointerId === gPointer.sinkPointerId) {
    gPointer.screenX = pt.x;
    gPointer.screenY = pt.y;
  }
};

gPointer.onUp = function(event, cancelled) {
  if (
    event &&
    gEnv.canvas.releasePointerCapture &&
    gEnv.canvas.hasPointerCapture &&
    gEnv.canvas.hasPointerCapture(event.pointerId)
  ) {
    gEnv.canvas.releasePointerCapture(event.pointerId);
  }
  if (event) {
    gPointer.activePointers.delete(event.pointerId);
    if (gPointer.launching && event.pointerId === gPointer.launchPointerId) {
      if (!cancelled) {
        var launch = getLaunchVelocity();
        var p = new Particle(launch.x, launch.y, gEnv.kLaunchMass, launch.vx, launch.vy);
        resolveBounds(p);
        gEnv.particles.push(p);
        computeAccelerations();
      }
      cancelLaunch();
      if (gEnv.paused) {
        renderEnv();
      }
    }
    if (event.pointerId === gPointer.sinkPointerId) {
      clearSink();
    }
  } else {
    gPointer.activePointers.clear();
    clearSink();
    cancelLaunch();
  }
  if (gPointer.activePointers.size < 2) {
    gPointer.pinchStartDist = 0;
  }
};

gPointer.onCancel = function(event) {
  gPointer.onUp(event, true);
};

gPointer.onWheel = function(event) {
  event.preventDefault();
  var factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
  setZoom(gCamera.zoom * factor);
};

// Presets
function zeroNetMomentum(particles) {
  var totalMass = 0;
  var px = 0;
  var py = 0;
  for (var i = 0; i < particles.length; i++) {
    totalMass += particles[i].mass;
    px += particles[i].mass * particles[i].vx;
    py += particles[i].mass * particles[i].vy;
  }
  if (totalMass <= 0) {
    return;
  }
  var dvx = px / totalMass;
  var dvy = py / totalMass;
  for (var j = 0; j < particles.length; j++) {
    particles[j].vx -= dvx;
    particles[j].vy -= dvy;
  }
}

function spawnRandom() {
  gEnv.particles = [];
  var cx = gEnv.xlim * 0.5;
  var cy = gEnv.ylim * 0.5;
  var G = gEnv.kEnableGrav ? gEnv.kGravity : 150;
  var maxCloudR = 390;
  var swirlDir = Math.random() < 0.5 ? 1 : -1;

  // 1. Place all bodies first (skewed mass distribution: 2 attractors, inner core, wider outer halo)
  for (var i = 0; i < gEnv.kParticleCount; i++) {
    var isCore = i < 18;
    var mass;
    if (i < 2) {
      mass = 46 + Math.random() * 22;
    } else if (i < 8) {
      mass = 13 + Math.random() * 11;
    } else {
      mass = 3.5 + Math.random() * 6.5;
    }

    var r = radiusFromMass(mass);
    var x, y;

    for (var attempt = 0; attempt < 30; attempt++) {
      var theta = Math.random() * 2 * Math.PI;
      var rad;
      if (i < 2) {
        rad = 45 + Math.random() * 55;
      } else if (isCore) {
        rad = 40 + Math.random() * 115;
      } else {
        rad = 145 + Math.sqrt(Math.random()) * (maxCloudR - 145);
      }
      x = cx + Math.cos(theta) * rad;
      y = cy + Math.sin(theta) * rad;

      var overlaps = false;
      for (var j = 0; j < gEnv.particles.length; j++) {
        var other = gEnv.particles[j];
        var minDist = r + other.radius + 7;
        if (Math.hypot(x - other.x, y - other.y) < minDist) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        break;
      }
    }

    gEnv.particles.push(new Particle(x, y, mass, 0, 0));
  }

  // 2. Assign velocities using actual enclosed mass at each body's radius
  for (var k = 0; k < gEnv.particles.length; k++) {
    var p = gEnv.particles[k];
    var dx = p.x - cx;
    var dy = p.y - cy;
    var dist = Math.hypot(dx, dy) || 1;
    var radX = dx / dist;
    var radY = dy / dist;
    var tanX = -radY * swirlDir;
    var tanY = radX * swirlDir;

    var enclosedMass = 0;
    for (var m = 0; m < gEnv.particles.length; m++) {
      if (m === k) {
        continue;
      }
      var o = gEnv.particles[m];
      if (Math.hypot(o.x - cx, o.y - cy) <= dist * 1.05) {
        enclosedMass += o.mass;
      }
    }
    var vCirc = Math.sqrt((G * Math.max(enclosedMass, 40)) / dist);

    if (k < 18) {
      // Inner turbulent core: sub-Keplerian + chaotic scatter => forms dancing rubble-pile core(s)
      var randAngle = Math.random() * 2 * Math.PI;
      var vSwirl = vCirc * (0.45 + Math.random() * 0.35);
      var vNoise = vCirc * (0.15 + Math.random() * 0.35);
      p.vx = tanX * vSwirl + Math.cos(randAngle) * vNoise;
      p.vy = tanY * vSwirl + Math.sin(randAngle) * vNoise;
    } else {
      // Outer halo: locally Keplerian-scaled with varied eccentricity and ~15% retrograde orbits
      var dir = Math.random() < 0.15 ? -1 : 1;
      var vTan = vCirc * (0.84 + Math.random() * 0.24) * dir;
      var vRad = vCirc * (Math.random() - 0.5) * 0.32;
      p.vx = tanX * vTan + radX * vRad;
      p.vy = tanY * vTan + radY * vRad;
    }
  }

  zeroNetMomentum(gEnv.particles);
}

function spawnAccretionDisk() {
  gEnv.particles = [];
  var cx = gEnv.xlim * 0.5;
  var cy = gEnv.ylim * 0.5;
  var G = gEnv.kGravity;

  // Central proto-star seed
  var seedMass = 110;
  gEnv.particles.push(new Particle(cx, cy, seedMass, 0, 0));

  var count = 85;
  var rMin = 42;
  var rMax = 350;
  var approxDiskMass = 640;

  for (var i = 0; i < count; i++) {
    var mass = 4 + Math.random() * 8;
    var pr = radiusFromMass(mass);
    var frac = (i + Math.random()) / count;
    // Denser inner disk, sparser outer orbits
    var dist = rMin + Math.pow(frac, 0.9) * (rMax - rMin);
    var theta = Math.random() * 2 * Math.PI;
    var x = cx + Math.cos(theta) * dist;
    var y = cy + Math.sin(theta) * dist;

    // Avoid spawning overlapping another body
    for (var attempt = 0; attempt < 15; attempt++) {
      var overlaps = false;
      for (var j = 0; j < gEnv.particles.length; j++) {
        var o = gEnv.particles[j];
        if (Math.hypot(x - o.x, y - o.y) < pr + o.radius + 3) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        break;
      }
      theta = Math.random() * 2 * Math.PI;
      x = cx + Math.cos(theta) * dist;
      y = cy + Math.sin(theta) * dist;
    }

    var enclosedMass = seedMass + approxDiskMass * Math.pow((dist - rMin) / (rMax - rMin), 1.15);
    var vCirc = Math.sqrt((G * enclosedMass) / dist);
    // Slightly sub-Keplerian inner dust accretes; outer dust settles into orbits
    var speedFactor = dist < 140 ? (0.8 + Math.random() * 0.2) : (0.92 + Math.random() * 0.14);
    var vTan = vCirc * speedFactor;
    var vRad = (Math.random() - 0.5) * 3;

    // Counter-clockwise tangent (-sin, cos)
    var vx = -Math.sin(theta) * vTan + Math.cos(theta) * vRad;
    var vy = Math.cos(theta) * vTan + Math.sin(theta) * vRad;
    gEnv.particles.push(new Particle(x, y, mass, vx, vy));
  }

  zeroNetMomentum(gEnv.particles);
}

function spawnSolarSystem() {
  gEnv.particles = [];
  var cx = gEnv.xlim * 0.5;
  var cy = gEnv.ylim * 0.5;
  var G = gEnv.kGravity;
  var starMass = 460;

  var star = new Particle(cx, cy, starMass, 0, 0);
  gEnv.particles.push(star);

  var planets = [
    { dist: 78,  mass: 6,  angle: 0.4,  ecc: 1.00 },
    { dist: 122, mass: 12, angle: 2.3,  ecc: 1.00 },
    { dist: 172, mass: 18, angle: 4.1,  ecc: 1.00 },
    { dist: 230, mass: 10, angle: 1.2,  ecc: 0.97 },
    { dist: 305, mass: 36, angle: 5.2,  ecc: 1.00 },
    { dist: 405, mass: 14, angle: 3.0,  ecc: 0.88 } // Slightly eccentric outer body
  ];

  for (var i = 0; i < planets.length; i++) {
    var spec = planets[i];
    var x = cx + Math.cos(spec.angle) * spec.dist;
    var y = cy + Math.sin(spec.angle) * spec.dist;
    var vCirc = Math.sqrt((G * (starMass + spec.mass)) / spec.dist) * spec.ecc;
    var vx = -Math.sin(spec.angle) * vCirc;
    var vy = Math.cos(spec.angle) * vCirc;
    gEnv.particles.push(new Particle(x, y, spec.mass, vx, vy));
  }

  zeroNetMomentum(gEnv.particles);
}

function loadPreset(name, applyDefaults) {
  if (name !== "random" && name !== "accretion" && name !== "solar") {
    name = "random";
  }
  gEnv.preset = name;

  if (applyDefaults) {
    if (name === "accretion") {
      gEnv.kGravity = 150;
      gEnv.kEnableGrav = true;
      gEnv.kEnableDrag = false;
      gEnv.collisionMode = "merge";
      gEnv.boundsMode = "open";
      gEnv.showTrails = true;
      gCamera.zoom = 0.8;
    } else if (name === "solar") {
      gEnv.kGravity = 150;
      gEnv.kEnableGrav = true;
      gEnv.kEnableDrag = false;
      gEnv.collisionMode = "merge";
      gEnv.boundsMode = "open";
      gEnv.showTrails = true;
      gCamera.zoom = 0.72;
    } else {
      gEnv.kGravity = 150;
      gEnv.kEnableGrav = true;
      gEnv.kEnableDrag = false;
      gEnv.collisionMode = "bounce";
      gEnv.boundsMode = "open";
      gEnv.showTrails = true;
      gCamera.zoom = 0.8;
    }
  }

  gPointer.onUp(null, true);
  gClock.lastMs = null;
  gEnv.visitorTimer = Math.min(70, nextVisitorInterval());
  gCamera.x = gEnv.xlim * 0.5;
  gCamera.y = gEnv.ylim * 0.5;

  if (name === "accretion") {
    spawnAccretionDisk();
  } else if (name === "solar") {
    spawnSolarSystem();
  } else {
    spawnRandom();
  }

  computeAccelerations();
  renderEnv();
  syncControls();
}

// Loop & lifecycle
function formatSpeed(val) {
  return (Math.round(val * 100) / 100).toFixed(val % 1 === 0 ? 1 : (val * 10) % 1 === 0 ? 1 : 2) + "×";
}

function onTick(nowMs) {
  if (gClock.lastMs === null) {
    gClock.lastMs = nowMs;
  }
  var rawDt = (nowMs - gClock.lastMs) / 100;
  gClock.lastMs = nowMs;
  var baseDt = Math.min(Math.max(rawDt, 0), 0.25);
  var dt = baseDt * gEnv.timeScale;

  if (!gEnv.paused && dt > 0) {
    stepPhysics(dt);
    renderEnv();
  }

  window.requestAnimationFrame(onTick);
}

function stepOnce() {
  pause(true);
  stepPhysics(0.2);
  renderEnv();
}

function pause(state) {
  if (state == null) {
    state = !gEnv.paused;
  }
  if (state !== gEnv.paused) {
    gEnv.paused = state;
    if (!state) {
      gClock.lastMs = null;
    }
  }
  syncControls();
}

function setGravity(value) {
  var clamped = Math.max(0, Math.min(1000, Math.round(value)));
  gEnv.kGravity = clamped;
  gEnv.kEnableGrav = clamped > 0;
  computeAccelerations();
  syncControls();
}

function setTimeScale(value) {
  var snapped = Math.round(value * 4) / 4;
  gEnv.timeScale = Math.max(0.25, Math.min(4.0, snapped));
  if (gEnv.paused) {
    renderEnv();
  }
  syncControls();
}

function setDragEnabled(enabled) {
  gEnv.kEnableDrag = Boolean(enabled);
  computeAccelerations();
  syncControls();
}

function setCollisionMode(mode) {
  gEnv.collisionMode = mode === "merge" ? "merge" : "bounce";
  syncControls();
}

function setBoundsMode(mode) {
  if (mode !== "wall" && mode !== "wrap" && mode !== "open") {
    mode = "wall";
  }
  gEnv.boundsMode = mode;

  if (mode === "open") {
    gEnv.visitorTimer = Math.min(60, nextVisitorInterval());
  } else {
    for (var i = 0; i < gEnv.particles.length; i++) {
      resolveBounds(gEnv.particles[i]);
      gEnv.particles[i].trail = [];
    }
  }
  computeAccelerations();
  if (gEnv.paused) {
    renderEnv();
  }
  syncControls();
}

function cycleBoundsMode() {
  var next =
    gEnv.boundsMode === "wall" ? "wrap" :
    gEnv.boundsMode === "wrap" ? "open" : "wall";
  setBoundsMode(next);
}

function setPointerMode(mode) {
  gEnv.pointerMode = mode === "launch" ? "launch" : "well";
  clearSink();
  cancelLaunch();
  if (gEnv.paused) {
    renderEnv();
  }
  syncControls();
}

function setTrailsEnabled(enabled) {
  gEnv.showTrails = Boolean(enabled);
  if (!gEnv.showTrails) {
    for (var i = 0; i < gEnv.particles.length; i++) {
      gEnv.particles[i].trail = [];
    }
  }
  if (gEnv.paused) {
    renderEnv();
  }
  syncControls();
}

function setVisitorRate(value) {
  var rate = Math.max(0, Math.min(10, Math.round(value)));
  gEnv.visitorRate = rate;
  if (rate > 0) {
    var next = nextVisitorInterval();
    if (gEnv.visitorTimer <= 0 || gEnv.visitorTimer > next) {
      gEnv.visitorTimer = next;
    }
  }
  syncControls();
}

function setZoom(value) {
  gCamera.zoom = Math.max(gCamera.minZoom, Math.min(gCamera.maxZoom, value));
  if (gEnv.paused) {
    renderEnv();
  }
  syncControls();
}

function resetEnv() {
  loadPreset(gEnv.preset, false);
}

// UI Controls
var gControls = {};

function syncControls() {
  if (gControls.presetSelect) {
    gControls.presetSelect.value = gEnv.preset;
  }
  if (gControls.pauseBtn) {
    gControls.pauseBtn.textContent = gEnv.paused ? "Play" : "Pause";
    gControls.pauseBtn.setAttribute("aria-pressed", String(gEnv.paused));
  }
  if (gControls.toolBtn) {
    var isLaunch = gEnv.pointerMode === "launch";
    gControls.toolBtn.textContent = isLaunch ? "Tool: Launch" : "Tool: Well";
    gControls.toolBtn.classList.toggle("active", isLaunch);
    gControls.toolBtn.setAttribute("aria-pressed", String(isLaunch));
  }
  if (gControls.dragBtn) {
    gControls.dragBtn.textContent = gEnv.kEnableDrag ? "Drag: On" : "Drag: Off";
    gControls.dragBtn.classList.toggle("active", gEnv.kEnableDrag);
    gControls.dragBtn.setAttribute("aria-pressed", String(gEnv.kEnableDrag));
  }
  if (gControls.collisionBtn) {
    var isMerge = gEnv.collisionMode === "merge";
    gControls.collisionBtn.textContent = isMerge ? "Collisions: Merge" : "Collisions: Bounce";
    gControls.collisionBtn.classList.toggle("active", isMerge);
    gControls.collisionBtn.setAttribute("aria-pressed", String(isMerge));
  }
  if (gControls.boundsBtn) {
    var label =
      gEnv.boundsMode === "open" ? "Bounds: Open" :
      gEnv.boundsMode === "wrap" ? "Bounds: Wrap" : "Bounds: Wall";
    gControls.boundsBtn.textContent = label;
    gControls.boundsBtn.classList.toggle("active", gEnv.boundsMode !== "wall");
  }
  if (gControls.trailsBtn) {
    gControls.trailsBtn.textContent = gEnv.showTrails ? "Trails: On" : "Trails: Off";
    gControls.trailsBtn.classList.toggle("active", gEnv.showTrails);
    gControls.trailsBtn.setAttribute("aria-pressed", String(gEnv.showTrails));
  }
  if (gControls.visitorRateSlider) {
    gControls.visitorRateSlider.value = String(gEnv.visitorRate);
    gControls.visitorRateSlider.disabled = gEnv.boundsMode !== "open";
    gControls.visitorRateSlider.title = gEnv.boundsMode === "open"
      ? "Rate of interstellar visitors entering the system"
      : "Available in Bounds: Open mode";
  }
  if (gControls.visitorRateVal) {
    gControls.visitorRateVal.textContent = gEnv.visitorRate > 0 ? (gEnv.visitorRate / 10).toFixed(1) + "/s" : "Off";
  }
  if (gControls.gravitySlider) {
    gControls.gravitySlider.value = String(gEnv.kGravity);
  }
  if (gControls.gravityVal) {
    gControls.gravityVal.textContent = String(gEnv.kGravity);
  }
  if (gControls.speedSlider) {
    gControls.speedSlider.value = String(gEnv.timeScale);
  }
  if (gControls.speedVal) {
    gControls.speedVal.textContent = formatSpeed(gEnv.timeScale);
  }
  if (gControls.zoomResetBtn) {
    gControls.zoomResetBtn.textContent = gCamera.zoom.toFixed(1) + "×";
  }
}

function initControls() {
  gControls.presetSelect = document.getElementById("select-preset");
  gControls.pauseBtn = document.getElementById("btn-pause");
  gControls.stepBtn = document.getElementById("btn-step");
  gControls.resetBtn = document.getElementById("btn-reset");
  gControls.toolBtn = document.getElementById("btn-tool");
  gControls.dragBtn = document.getElementById("btn-drag");
  gControls.collisionBtn = document.getElementById("btn-collision");
  gControls.boundsBtn = document.getElementById("btn-bounds");
  gControls.trailsBtn = document.getElementById("btn-trails");
  gControls.gravitySlider = document.getElementById("slider-gravity");
  gControls.gravityVal = document.getElementById("val-gravity");
  gControls.speedSlider = document.getElementById("slider-speed");
  gControls.speedVal = document.getElementById("val-speed");
  gControls.visitorRateSlider = document.getElementById("slider-visitors");
  gControls.visitorRateVal = document.getElementById("val-visitors");
  gControls.zoomOutBtn = document.getElementById("btn-zoom-out");
  gControls.zoomResetBtn = document.getElementById("btn-zoom-reset");
  gControls.zoomInBtn = document.getElementById("btn-zoom-in");

  if (gControls.presetSelect) {
    gControls.presetSelect.addEventListener("change", function(event) {
      loadPreset(event.target.value, true);
    });
  }
  if (gControls.pauseBtn) {
    gControls.pauseBtn.addEventListener("click", function() {
      pause(!gEnv.paused);
    });
  }
  if (gControls.stepBtn) {
    gControls.stepBtn.addEventListener("click", function() {
      stepOnce();
    });
  }
  if (gControls.resetBtn) {
    gControls.resetBtn.addEventListener("click", function() {
      resetEnv();
    });
  }
  if (gControls.toolBtn) {
    gControls.toolBtn.addEventListener("click", function() {
      setPointerMode(gEnv.pointerMode === "well" ? "launch" : "well");
    });
  }
  if (gControls.dragBtn) {
    gControls.dragBtn.addEventListener("click", function() {
      setDragEnabled(!gEnv.kEnableDrag);
    });
  }
  if (gControls.collisionBtn) {
    gControls.collisionBtn.addEventListener("click", function() {
      setCollisionMode(gEnv.collisionMode === "bounce" ? "merge" : "bounce");
    });
  }
  if (gControls.boundsBtn) {
    gControls.boundsBtn.addEventListener("click", function() {
      cycleBoundsMode();
    });
  }
  if (gControls.trailsBtn) {
    gControls.trailsBtn.addEventListener("click", function() {
      setTrailsEnabled(!gEnv.showTrails);
    });
  }
  if (gControls.gravitySlider) {
    gControls.gravitySlider.addEventListener("input", function(event) {
      setGravity(Number(event.target.value));
    });
  }
  if (gControls.speedSlider) {
    gControls.speedSlider.addEventListener("input", function(event) {
      setTimeScale(Number(event.target.value));
    });
  }
  if (gControls.visitorRateSlider) {
    gControls.visitorRateSlider.addEventListener("input", function(event) {
      setVisitorRate(Number(event.target.value));
    });
  }
  if (gControls.zoomOutBtn) {
    gControls.zoomOutBtn.addEventListener("click", function() {
      setZoom(gCamera.zoom / 1.25);
    });
  }
  if (gControls.zoomResetBtn) {
    gControls.zoomResetBtn.addEventListener("click", function() {
      setZoom(1.0);
    });
  }
  if (gControls.zoomInBtn) {
    gControls.zoomInBtn.addEventListener("click", function() {
      setZoom(gCamera.zoom * 1.25);
    });
  }
  syncControls();
}

function initEnv() {
  initControls();
  loadPreset("random", true);
  gEnv.canvas.addEventListener("pointerdown", gPointer.onDown);
  gEnv.canvas.addEventListener("pointermove", gPointer.onMove);
  gEnv.canvas.addEventListener("pointerup", gPointer.onUp);
  gEnv.canvas.addEventListener("pointercancel", gPointer.onCancel);
  gEnv.canvas.addEventListener("wheel", gPointer.onWheel, { passive: false });
  window.requestAnimationFrame(onTick);
}

// Keyboard shortcuts
document.addEventListener("keydown", function(event) {
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  if (
    event.target &&
    (event.target.tagName === "INPUT" ||
      event.target.tagName === "TEXTAREA" ||
      event.target.tagName === "SELECT")
  ) {
    return;
  }
  var keyName = event.key.toLowerCase();

  if (keyName === "s") {
    stepOnce();
  } else if (keyName === "p") {
    pause(!gEnv.paused);
  } else if (keyName === "l") {
    setPointerMode(gEnv.pointerMode === "well" ? "launch" : "well");
  } else if (keyName === "d") {
    setDragEnabled(!gEnv.kEnableDrag);
  } else if (keyName === "c") {
    setCollisionMode(gEnv.collisionMode === "bounce" ? "merge" : "bounce");
  } else if (keyName === "b") {
    cycleBoundsMode();
  } else if (keyName === "t") {
    setTrailsEnabled(!gEnv.showTrails);
  } else if (keyName === "r") {
    resetEnv();
  } else if (keyName === "+" || keyName === "=") {
    setZoom(gCamera.zoom * 1.25);
  } else if (keyName === "-" || keyName === "_") {
    setZoom(gCamera.zoom / 1.25);
  } else if (keyName === "0") {
    setZoom(1.0);
  } else if (keyName === "[") {
    setTimeScale(gEnv.timeScale - 0.25);
  } else if (keyName === "]") {
    setTimeScale(gEnv.timeScale + 0.25);
  } else if (keyName === "g") {
    if (event.shiftKey) {
      setGravity(gEnv.kGravity * 0.75);
    } else {
      setGravity(gEnv.kGravity === 0 ? 10 : gEnv.kGravity * 1.25);
    }
  }
}, false);

initEnv();
