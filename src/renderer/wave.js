(() => {
  'use strict';

  const HORIZON_VS = `
    attribute vec2 a_pos;
    void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
  `;

  const HORIZON_FS = `
    precision highp float;

    uniform vec2 u_res;
    uniform float u_dpr;
    uniform float u_time;
    uniform float u_hidden;
    uniform float u_reduced;
    uniform vec2 u_edgeFadeLR;
    uniform vec2 u_boxCenter;
    uniform vec2 u_boxHalf;
    uniform float u_boxRadius;

    float sdRoundedBox(vec2 p, vec2 b, float r) {
      vec2 q = abs(p) - b + vec2(r);
      return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
    }

    float envNote(float t, float startT, float attack, float decay) {
      float dt = t - startT;
      if (dt <= 0.0) return 0.0;
      return smoothstep(0.0, attack, dt) * exp(-dt * decay);
    }

    // Physically decelerating acoustic wave: fast launch, smooth dispersion & width expansion.
    float appleWave(float dist, float t, float startT, float maxReach, float decel, float baseW, float fadeRate) {
      float dt = t - startT;
      if (dt <= 0.0) return 0.0;
      float progress = 1.0 - exp(-dt * decel);
      float front = maxReach * progress;
      float width = baseW + front * 0.22;
      float band = exp(-pow((dist - front) / width, 2.0));
      float env = smoothstep(0.0, 0.05, dt) * exp(-dt * fadeRate);
      return band * env;
    }

    // Subtle 8-bit dither eliminates concentric banding on dark OLED/IPS displays.
    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 px = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / max(u_dpr, 1.0);
      vec2 cssRes = u_res / max(u_dpr, 1.0);
      float t = u_time;

      // One unified musical breath synced to F5 (0.00s) -> A5+D5 chord bloom (0.18s).
      float n1 = envNote(t, 0.00, 0.055, 2.8) * 0.58;
      float n2 = envNote(t, 0.16, 0.075, 2.05) * 0.92;
      float master = clamp(n1 + n2, 0.0, 1.2);

      // Living optical caustics — subtle warm-pearl to cool-silver refraction drift.
      vec2 rel = px - u_boxCenter;
      float angle = atan(rel.y, rel.x);
      float caustic = 0.5 + 0.5 * sin(angle * 2.0 - t * 2.6 + rel.x * 0.012);
      float shimmer = 0.5 + 0.5 * cos(angle * 3.0 + t * 2.1 - rel.y * 0.014);

      vec3 pureWhite = vec3(1.0, 1.0, 1.0);
      vec3 coolPearl = vec3(0.79, 0.88, 1.0);
      vec3 warmOpal  = vec3(0.95, 0.90, 0.99);
      vec3 deepMist  = vec3(0.68, 0.78, 0.96);
      vec3 glassTint = mix(coolPearl, warmOpal, caustic * 0.42 + shimmer * 0.18);

      float radiance = 0.0;
      float specMix = 0.0;
      float waveMix = 0.0;

      if (u_hidden > 0.5) {
        float dx = rel.x;
        float dy = max(px.y, 0.0);

        // Silky optical horizon pouring from y = 0 with gentle lateral breathing.
        float spreadX = 96.0 + master * 78.0 + caustic * 12.0;
        float horiz = exp(-pow(dx / spreadX, 2.0));

        // Inverse-square specular bezel core (crisp near y=0, silky exponential tail).
        float bezel = (1.0 / (1.0 + pow(dy / (2.6 + master * 2.2), 1.85)))
          * exp(-pow(dx / (74.0 + master * 58.0), 2.0));

        // Deep velvety light wash cascading downward.
        float wash = exp(-dy / (24.0 + master * 38.0)) * horiz;

        // Single decelerating acoustic wave packet through the mist.
        float dist = length(vec2(dx * 0.44, dy * 1.15));
        float wave = u_reduced > 0.5 ? 0.0
          : appleWave(dist, t, 0.14, 138.0, 3.2, 10.0, 2.25)
            * exp(-dist / 120.0) * smoothstep(0.0, 7.0, dy);

        radiance = bezel * master * 0.98 + wash * master * 0.46 + wave * 0.48;
        specMix = clamp(bezel * 1.15 + wave * 0.35, 0.0, 1.0);
        waveMix = clamp(wave * 1.3, 0.0, 1.0);
      } else {
        float sd = sdRoundedBox(rel, u_boxHalf, u_boxRadius);
        float outD = max(sd, 0.0);

        // Inverse-square glass rim light + velvety atmospheric bloom + decelerating contour wave.
        float topWaveFade = smoothstep(0.0, 14.0, px.y);
        float rim = (1.0 / (1.0 + pow(outD / (4.2 + master * 3.4), 1.8))) * master;
        float bloom = exp(-outD / (18.0 + master * 17.0)) * master;
        float wave = u_reduced > 0.5 ? 0.0
          : appleWave(outD, t, 0.14, 78.0, 3.6, 7.5, 2.45)
            * exp(-outD / 66.0) * topWaveFade;

        // Subtle living caustic modulation along the glass rim.
        float rimMod = 0.88 + 0.12 * caustic;
        radiance = rim * 0.72 * rimMod + bloom * 0.32 + wave * 0.46;
        specMix = clamp(rim * 0.92 + wave * 0.42, 0.0, 1.0);
        waveMix = clamp(wave * 1.25, 0.0, 1.0);
      }

      // Smooth optical vignette before floating window edges (zero hard cuts).
      float fadeL = mix(1.0, smoothstep(0.0, 64.0, px.x), u_edgeFadeLR.x);
      float fadeR = mix(1.0, smoothstep(0.0, 64.0, cssRes.x - px.x), u_edgeFadeLR.y);
      float fadeB = smoothstep(0.0, 56.0, cssRes.y - px.y);
      radiance *= fadeL * fadeR * fadeB;

      // Soft filmic shoulder (1 - exp(-x)) for natural optical roll-off without clipping.
      float alpha = 1.0 - exp(-radiance * 1.18);
      // Micro-dither only where light is present to eliminate 8-bit dark banding.
      float dither = (hash12(gl_FragCoord.xy + fract(t) * 60.0) - 0.5) / 255.0;
      alpha = clamp(alpha + dither * step(0.002, alpha), 0.0, 1.0);

      vec3 col = mix(deepMist, glassTint, clamp(alpha * 1.15 + waveMix * 0.3, 0.0, 1.0));
      col = mix(col, pureWhite, specMix * 0.82);
      gl_FragColor = vec4(col * alpha, alpha);
    }
  `;

  let ctx;
  let horizonGl = null;
  let horizonFrame;
  let waveStartedAt = 0;

  function ensureHorizonGl() {
    const { completionWave } = ctx.dom;
    if (horizonGl || !completionWave) return horizonGl;
    const gl = completionWave.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
    });
    if (!gl) return null;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, HORIZON_VS);
    const fs = compile(gl.FRAGMENT_SHADER, HORIZON_FS);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    horizonGl = {
      gl,
      u: {
        res: gl.getUniformLocation(prog, 'u_res'),
        dpr: gl.getUniformLocation(prog, 'u_dpr'),
        time: gl.getUniformLocation(prog, 'u_time'),
        hidden: gl.getUniformLocation(prog, 'u_hidden'),
        reduced: gl.getUniformLocation(prog, 'u_reduced'),
        edgeFadeLR: gl.getUniformLocation(prog, 'u_edgeFadeLR'),
        boxCenter: gl.getUniformLocation(prog, 'u_boxCenter'),
        boxHalf: gl.getUniformLocation(prog, 'u_boxHalf'),
        boxRadius: gl.getUniformLocation(prog, 'u_boxRadius'),
      },
    };
    return horizonGl;
  }

  function playCompletionWave(fromHidden = false) {
    const { completionWave, hoverZone, island } = ctx.dom;
    if (!completionWave) return;
    const now = Date.now();
    if (completionWave.hasAttribute('data-active') && now - waveStartedAt < 250) return;
    waveStartedAt = now;
    if (horizonFrame !== undefined) {
      cancelAnimationFrame(horizonFrame);
      horizonFrame = undefined;
    }

    const glCtx = ensureHorizonGl();
    if (!glCtx) return;

    const hiddenMode = fromHidden || !ctx.state.islandVisible;
    const align = document.body.dataset.align || 'center';
    const offsetX = parseFloat(hoverZone.style.getPropertyValue('--custom-offset-x')) || 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(window.innerWidth * dpr));
    const height = Math.max(1, Math.round(window.innerHeight * dpr));
    if (completionWave.width !== width || completionWave.height !== height) {
      completionWave.width = width;
      completionWave.height = height;
    }
    glCtx.gl.viewport(0, 0, width, height);

    const compactHeightPx = parseFloat(ctx.cssToken('--compact-height')) || 34;
    const compactRadiusPx = parseFloat(ctx.cssToken('--compact-radius')) || compactHeightPx / 2;
    let cx = window.innerWidth / 2 + offsetX;
    let cy = 0;
    let halfW = Math.max(46, (ctx.state.compactWidth || 92) / 2);
    let halfH = compactHeightPx / 2;
    let radius = Math.min(compactRadiusPx, halfW, halfH);

    if (hiddenMode) {
      if (align === 'left') cx = 12 + halfW;
      else if (align === 'right') cx = window.innerWidth - 12 - halfW;
      cy = 0;
    } else {
      const rect = island.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        cx = rect.left + rect.width / 2;
        cy = rect.top + rect.height / 2;
        halfW = rect.width / 2;
        halfH = rect.height / 2;
        radius = Math.min(ctx.readBorderRadius(island), halfW, halfH);
      }
    }

    completionWave.dataset.hidden = String(hiddenMode);
    completionWave.setAttribute('data-active', '');

    const fadeL = align === 'left' ? 0.0 : 1.0;
    const fadeR = align === 'right' ? 0.0 : 1.0;
    const startMs = performance.now();
    const durationSec = 1.85;
    const draw = (ts) => {
      const elapsed = (ts - startMs) / 1000;
      const { gl, u } = glCtx;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (elapsed >= durationSec) {
        horizonFrame = undefined;
        completionWave.removeAttribute('data-active');
        return;
      }
      gl.uniform2f(u.res, width, height);
      gl.uniform1f(u.dpr, dpr);
      gl.uniform1f(u.time, elapsed);
      gl.uniform1f(u.hidden, hiddenMode ? 1.0 : 0.0);
      gl.uniform1f(u.reduced, ctx.reducedMotion.matches ? 1.0 : 0.0);
      gl.uniform2f(u.edgeFadeLR, fadeL, fadeR);
      gl.uniform2f(u.boxCenter, cx, cy);
      gl.uniform2f(u.boxHalf, halfW, halfH);
      gl.uniform1f(u.boxRadius, radius);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      horizonFrame = requestAnimationFrame(draw);
    };
    horizonFrame = requestAnimationFrame(draw);
  }

  function pulseIslandBorder() {
    if (!ctx.state.islandVisible || ctx.reducedMotion.matches) return;
    const { island } = ctx.dom;
    const borderRest = ctx.cssToken('--border-control');
    const shellShadow = ctx.cssToken('--shell-shadow');
    const pulseBorderMid = ctx.cssToken('--pulse-border-mid');
    const pulseShadowMid = ctx.cssToken('--pulse-shadow-mid');
    const pulseBorderPeak = ctx.cssToken('--pulse-border-peak');
    const pulseShadowPeak = ctx.cssToken('--pulse-shadow-peak');
    const pulseBorderFade = ctx.cssToken('--pulse-border-fade');
    island.animate([
      { scale: 1, borderColor: borderRest, boxShadow: shellShadow },
      { scale: 1.012, borderColor: pulseBorderMid, boxShadow: pulseShadowMid, offset: 0.14 },
      { scale: 1.02, borderColor: pulseBorderPeak, boxShadow: pulseShadowPeak, offset: 0.28 },
      { scale: 0.998, borderColor: pulseBorderFade, boxShadow: shellShadow, offset: 0.62 },
      { scale: 1, borderColor: borderRest, boxShadow: shellShadow },
    ], { duration: 1150, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }

  function init(sharedCtx) {
    ctx = sharedCtx;
    ctx.desktopWindow.onCompletionWave?.((info) => {
      const hiddenMode = Boolean(info?.hidden);
      if (info?.playSound) ctx.focus?.playTimerBell();
      if ((info?.playSound || info?.animateBorder) && !hiddenMode) pulseIslandBorder();
      playCompletionWave(hiddenMode);
    });
  }

  window.Island = window.Island || {};
  window.Island.wave = {
    init,
    playCompletionWave,
    pulseIslandBorder,
  };
})();
