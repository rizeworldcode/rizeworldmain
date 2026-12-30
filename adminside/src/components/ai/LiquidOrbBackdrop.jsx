import { useEffect, useRef, useState } from 'react';

const VERTEX_SHADER = `
  attribute vec2 aPosition;
  varying vec2 vUv;
  void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision highp float;

  varying vec2 vUv;
  uniform vec2 uResolution;
  uniform float uTime;

  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  float smax(float a, float b, float k) {
    return -smin(-a, -b, k);
  }

  mat2 rot2(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat2(c, -s, s, c);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbmTerrain(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      float n = 1.0 - abs(noise2(p) * 2.0 - 1.0);
      v += amp * n * n;
      p = m * p * 2.15 + vec2(13.7, 9.2);
      amp *= 0.48;
    }
    return v;
  }

  float gyroid(vec3 p) {
    return dot(sin(p), cos(p.yzx));
  }

  // Video-exact sculpture: smooth porcelain core sphere + cleanly rotating circular liquid layers
  float mapOrb(vec3 p) {
    float t = uTime * 0.65;

    // 1. Clean smooth central sphere
    float core = length(p) - 0.76;

    // 2. Primary circular perforated shell revolving steadily 360 deg around a tilted axis
    vec3 q = p;
    q.xy *= rot2(-0.28);
    q.xz *= rot2(t * 0.65);

    float r = length(q);
    float wave = 0.04 * sin(q.y * 3.0 + q.x * 2.0);
    float shell = abs(r - (1.01 + wave)) - 0.044;
    float holes = gyroid(vec3(q.x * 2.25, q.y * 2.75, q.z * 2.25)) + 0.14;
    float mantle = smax(shell, -holes, 0.065);

    // 3. Outer circular orbital ribbon layer 1 (tilted +32 deg, continuous integer-harmonic arcs)
    vec3 q1 = p;
    q1.xy *= rot2(0.56);
    q1.yz *= rot2(0.24);
    q1.xz *= rot2(t * 0.90);
    float r1 = length(q1);
    float a1 = atan(q1.z, q1.x);
    float ribbonBand1 = max(abs(r1 - 1.15) - 0.030, abs(q1.y + 0.08 * sin(a1 * 2.0)) - 0.13);
    float ribbonGap1 = sin(a1 * 2.0) + 0.25;
    float layer1 = smax(ribbonBand1, -ribbonGap1, 0.055);

    // 4. Outer circular orbital ribbon layer 2 (tilted -38 deg, smooth circular arcs + droplets)
    vec3 q2 = p;
    q2.xy *= rot2(-0.66);
    q2.yz *= rot2(-0.22);
    q2.xz *= rot2(-t * 0.72 + 1.1);
    float r2 = length(q2);
    float a2 = atan(q2.z, q2.x);
    float ribbonBand2 = max(abs(r2 - 1.24) - 0.025, abs(q2.y + 0.07 * cos(a2 * 3.0)) - 0.095);
    float ribbonGap2 = cos(a2 * 3.0) + 0.18;
    float layer2 = smax(ribbonBand2, -ribbonGap2, 0.050);

    // 5. Screen-tilted halo droplets revolving smoothly in a clean circle around the core
    float d = smin(core, mantle, 0.065);
    d = smin(d, layer1, 0.055);
    d = smin(d, layer2, 0.050);

    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float ang = t * 0.78 + fi * 1.5708;
      vec3 dp = vec3(cos(ang) * 1.26, 0.26 * sin(ang * 2.0 + fi), sin(ang) * 1.26);
      dp.xy *= rot2(-0.28);
      d = smin(d, length(p - dp) - 0.055, 0.07);
    }

    return d;
  }

  vec3 calcOrbNormal(vec3 p) {
    vec2 e = vec2(0.0022, 0.0);
    return normalize(vec3(
      mapOrb(p + e.xyy) - mapOrb(p - e.xyy),
      mapOrb(p + e.yxy) - mapOrb(p - e.yxy),
      mapOrb(p + e.yyx) - mapOrb(p - e.yyx)
    ));
  }

  float calcOrbAO(vec3 pos, vec3 nor) {
    float occ = 0.0;
    float sca = 1.0;
    for (int i = 0; i < 4; i++) {
      float h = 0.035 + 0.11 * float(i);
      float d = mapOrb(pos + h * nor);
      occ += (h - d) * sca;
      sca *= 0.65;
    }
    return clamp(1.0 - 2.1 * occ, 0.0, 1.0);
  }

  // Real soft shadows cast by the swirling liquid ribbons onto the inner core sphere
  float calcSoftShadow(vec3 ro, vec3 rd) {
    float res = 1.0;
    float t = 0.04;
    for (int i = 0; i < 10; i++) {
      float h = mapOrb(ro + rd * t);
      res = min(res, 6.5 * h / t);
      t += clamp(h, 0.04, 0.18);
      if (res < 0.02 || t > 1.8) break;
    }
    return clamp(res, 0.08, 1.0);
  }

  float terrainHeight(vec2 xz) {
    float ridge = fbmTerrain(xz * 0.56 + vec2(1.4, -2.1));
    float detail = noise2(xz * 4.0) * 0.055;
    return -1.42 + ridge * 0.45 + detail;
  }

  vec3 calcTerrainNormal(vec2 xz) {
    vec2 e = vec2(0.035, 0.0);
    float hL = terrainHeight(xz - e.xy);
    float hR = terrainHeight(xz + e.xy);
    float hD = terrainHeight(xz - e.yx);
    float hU = terrainHeight(xz + e.yx);
    return normalize(vec3(hL - hR, 2.0 * e.x, hD - hU));
  }

  void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution.xy) / min(uResolution.x, uResolution.y);

    // Pulled-back framing so the round rotating sculpture sits compactly behind the chatbox
    vec3 ro = vec3(0.0, 0.08, 6.10);
    vec3 rd = normalize(vec3(uv, -1.48));

    // Cold slate-charcoal atmosphere + soft horizon mist
    float skyGrad = clamp(vUv.y, 0.0, 1.0);
    vec3 bg = mix(vec3(0.03, 0.045, 0.065), vec3(0.01, 0.015, 0.024), skyGrad);
    float horizonMist = exp(-pow((vUv.y - 0.34) * 4.2, 2.0));
    bg += vec3(0.085, 0.125, 0.175) * horizonMist * 0.9;
    float orbHalo = exp(-dot(uv, uv) * 3.6);
    bg += vec3(0.11, 0.16, 0.21) * orbHalo * 0.5;

    vec3 col = bg;

    // 1. Dark rocky terrain along bottom horizon
    if (rd.y < -0.02) {
      float tGround = (-1.06 - ro.y) / rd.y;
      if (tGround > 0.0 && tGround < 30.0) {
        float tg = max(0.5, tGround - 1.2);
        bool hitTerrain = false;
        for (int i = 0; i < 24; i++) {
          vec3 gp = ro + rd * tg;
          float h = terrainHeight(gp.xz);
          float diff = gp.y - h;
          if (diff < 0.02) {
            hitTerrain = true;
            break;
          }
          tg += max(0.08, diff * 0.55);
          if (tg > 24.0) break;
        }
        if (hitTerrain) {
          vec3 gp = ro + rd * tg;
          vec3 gn = calcTerrainNormal(gp.xz);
          vec3 keyDir = normalize(vec3(-0.62, 0.74, 0.56));
          float diff = max(dot(gn, keyDir), 0.0);
          float rim = pow(clamp(1.0 - max(dot(gn, -rd), 0.0), 0.0, 1.0), 3.0);
          vec3 rockCol = vec3(0.035, 0.05, 0.07) * (0.36 + 1.45 * diff);
          rockCol += vec3(0.22, 0.28, 0.36) * pow(diff, 3.0) * 0.5;
          rockCol += vec3(0.14, 0.20, 0.26) * rim * 0.32;
          float fog = 1.0 - exp(-tg * 0.105);
          col = mix(rockCol, bg, clamp(fog, 0.0, 1.0));
        }
      }
    }

    // 2. Raymarch central 3D sculpture (bounding sphere radius ~1.65)
    float b = dot(ro, rd);
    float c = dot(ro, ro) - 2.75;
    float disc = b * b - c;
    if (disc > 0.0) {
      float tNear = max(0.0, -b - sqrt(disc));
      float tFar = -b + sqrt(disc);
      float t = tNear;
      bool hitOrb = false;
      for (int i = 0; i < 64; i++) {
        vec3 p = ro + rd * t;
        float d = mapOrb(p);
        if (d < 0.002) {
          hitOrb = true;
          break;
        }
        t += d * 0.85;
        if (t > tFar) break;
      }

      if (hitOrb) {
        vec3 pos = ro + rd * t;
        vec3 nor = calcOrbNormal(pos);
        float ao = calcOrbAO(pos, nor);

        vec3 keyLight = normalize(vec3(-0.68, 0.74, 0.62));
        vec3 fillLight = normalize(vec3(0.72, -0.25, -0.45));
        vec3 rimLight = normalize(vec3(0.55, 0.45, -0.75));

        float shadow = calcSoftShadow(pos + nor * 0.015, keyLight);
        float diff = max(dot(nor, keyLight), 0.0) * shadow;
        float fill = max(dot(nor, fillLight), 0.0);

        vec3 halfVec = normalize(keyLight - rd);
        float spec = pow(max(dot(nor, halfVec), 0.0), 32.0) * shadow;
        float softSpec = pow(max(dot(nor, halfVec), 0.0), 7.0) * shadow;
        float fresnel = pow(clamp(1.0 - max(dot(nor, -rd), 0.0), 0.0, 1.0), 3.0);

        // Satin-matte off-white porcelain shading matching the video
        vec3 baseMat = vec3(0.86, 0.89, 0.92);
        vec3 orbCol = vec3(0.025, 0.035, 0.05) * ao;
        orbCol += baseMat * diff * 0.95 * (0.35 + 0.65 * ao);
        orbCol += vec3(0.16, 0.22, 0.30) * fill * 0.25 * ao;
        orbCol += vec3(1.0, 1.0, 1.0) * spec * 0.50 * ao;
        orbCol += vec3(0.75, 0.80, 0.86) * softSpec * 0.18 * ao;
        orbCol += vec3(0.45, 0.70, 0.80) * fresnel * max(dot(nor, rimLight) * 0.5 + 0.5, 0.0) * 0.38;

        float bounce = clamp(0.5 - 0.5 * nor.y, 0.0, 1.0);
        orbCol += vec3(0.04, 0.055, 0.08) * bounce * ao;

        col = orbCol;
      }
    }

    // Subtle cinematic vignette
    float vig = smoothstep(1.38, 0.24, length(vUv - 0.5));
    col *= mix(0.66, 1.0, vig);

    // Tone mapping & contrast
    col = col / (col + vec3(0.72));
    col = pow(max(col, 0.0), vec3(0.90));

    gl_FragColor = vec4(col, 1.0);
  }
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

const LiquidOrbBackdrop = () => {
  const canvasRef = useRef(/** @type {HTMLCanvasElement | null} */ (null));
  const [webglReady, setWebglReady] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      setWebglReady(false);
      return undefined;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
      setWebglReady(false);
      return undefined;
    }

    const program = gl.createProgram();
    if (!program) {
      setWebglReady(false);
      return undefined;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setWebglReady(false);
      return undefined;
    }

    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const resLoc = gl.getUniformLocation(program, 'uResolution');
    const timeLoc = gl.getUniformLocation(program, 'uTime');

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const width = Math.max(1, Math.floor(window.innerWidth * dpr));
      const height = Math.max(1, Math.floor(window.innerHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    resize();
    window.addEventListener('resize', resize);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const startMs = performance.now();

    const renderFrame = (now) => {
      const elapsedSec = prefersReducedMotion ? 1.5 : (now - startMs) * 0.001;
      gl.uniform2f(resLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, elapsedSec);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden bg-[#05080d]">
      {webglReady ? (
        <canvas ref={canvasRef} className="w-full h-full block" />
      ) : (
        <div
          className="w-full h-full"
          style={{
            background:
              'radial-gradient(circle at 50% 44%, rgba(203,213,225,0.22) 0%, rgba(30,41,59,0.35) 26%, rgba(5,8,13,1) 68%)',
          }}
        />
      )}
    </div>
  );
};

export default LiquidOrbBackdrop;
