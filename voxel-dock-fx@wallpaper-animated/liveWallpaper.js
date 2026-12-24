import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const USE_CLUTTER_SHADER_EFFECT = !Shell.GLSLEffect;
const IDLE_CURSOR_COAST_US = 4000000; // 4s without pointer motion -> coast at <=20 FPS
const OCCLUSION_AREA_RATIO = 0.86;

const FRAGMENT_DECLARATIONS = `
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uPointer;
uniform vec2 uShockPos;
uniform float uShockTime;
uniform vec3 uShockColor;
uniform float uSpeed;
uniform float uIntensity;
uniform float uInteractive;
uniform float uPreset;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float noise2d(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
        v += amp * noise2d(p);
        p = rot * p * 2.02 + vec2(17.1, 31.7);
        amp *= 0.5;
    }
    return v;
}

float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - r;
}

vec3 renderVoxelPlane(
    vec2 p,
    float scale,
    float t,
    float seed,
    float px,
    vec2 ptr,
    float interactive
) {
    vec2 drift = vec2(t * 0.055 * (0.6 + seed * 0.3), -t * 0.11 * (0.7 + seed * 0.25));
    vec2 st = (p + drift) * scale;
    vec2 id = floor(st);
    vec2 gv = fract(st) - 0.5;

    float h = hash21(id + vec2(seed * 19.3, seed * 7.7));
    if (h < 0.75)
        return vec3(0.0);

    float h2 = fract(h * 31.7);
    vec2 orbit = vec2(
        sin(t * (0.85 + h2) + h * 6.2831),
        cos(t * (0.72 + h2 * 0.8) + h2 * 6.2831)
    ) * 0.21;

    vec2 localP = gv - orbit;
    float boxHalf = 0.062 + 0.056 * fract(h * 13.9);
    float cornerR = boxHalf * 0.28;
    float d = sdRoundedBox(localP, vec2(boxHalf), cornerR);

    float aa = px * scale * 1.45;
    float fill = 1.0 - smoothstep(-aa, aa, d);
    float rim = 1.0 - smoothstep(0.0, aa * 1.7, abs(d));
    float halo = exp(-max(d, 0.0) * 10.5);

    vec2 cellWorld = (id + 0.5 + orbit) / scale - drift;
    float ptrDist = length(cellWorld - ptr);
    float ptrBoost = 1.0 + interactive * 1.55 * exp(-ptrDist * 4.8);

    float pulse = 0.65 + 0.35 * sin(t * (1.7 + h2 * 1.6) + h * 12.0);

    vec3 cCyan = vec3(0.220, 0.741, 0.973);
    vec3 cIndigo = vec3(0.455, 0.490, 0.975);
    vec3 cIce = vec3(0.720, 0.955, 1.000);
    vec3 baseCol = mix(cCyan, cIndigo, smoothstep(0.75, 0.98, h));

    vec3 col = baseCol * (fill * 0.42 + halo * 0.26);
    col += mix(baseCol, cIce, 0.65) * rim * 0.88;
    return col * pulse * ptrBoost;
}
`;

const FRAGMENT_MAIN = `
    vec2 uv = vec2(cogl_tex_coord_in[0].st);
    float aspect = max(uResolution.x / max(uResolution.y, 1.0), 1.0);
    float px = 1.0 / max(uResolution.y, 720.0);
    float t = uTime * uSpeed;

    vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
    vec2 ptr = vec2((uPointer.x - 0.5) * aspect, uPointer.y - 0.5);
    vec2 shockP = vec2((uShockPos.x - 0.5) * aspect, uShockPos.y - 0.5);

    // 1. Expanding Shockwave Physics (from dock icon voxel bursts & desktop clicks)
    float shockActive = step(uShockTime, 2.4) * step(0.0001, uShockTime);
    vec2 toShock = p - shockP;
    float shockDist = length(toShock);
    float shockRadius = uShockTime * 0.88;
    float shockFade = shockActive * exp(-uShockTime * 1.85) * smoothstep(2.4, 0.0, uShockTime);
    float primaryRing = exp(-abs(shockDist - shockRadius) * 40.0);
    float echoRing = 0.45 * exp(-abs(shockDist - shockRadius * 0.72) * 56.0);
    float shockWave = (primaryRing + echoRing) * shockFade;

    vec2 shockDir = toShock / max(shockDist, 0.001);
    vec2 pWarped = p - shockDir * shockWave * 0.026 * uInteractive;

    // Smooth cursor magnetic field & parallax offset
    vec2 toPtr = pWarped - ptr;
    float ptrDist = length(toPtr);
    float ptrField = uInteractive * exp(-ptrDist * 3.6);
    vec2 parallax = (uPointer - vec2(0.5)) * uInteractive;

    // 2. Deep Obsidian-Graphite & Flowing Sapphire Aurora Base
    vec3 bgTop = vec3(0.024, 0.033, 0.056);
    vec3 bgMid = vec3(0.038, 0.054, 0.088);
    vec3 bgBot = vec3(0.026, 0.038, 0.064);
    vec3 col = mix(bgTop, bgMid, smoothstep(0.0, 0.55, uv.y));
    col = mix(col, bgBot, smoothstep(0.55, 1.0, uv.y));

    vec2 auroraUv = pWarped * 1.55 - parallax * 0.045;
    float n1 = fbm(auroraUv + vec2(t * 0.075, -t * 0.045));
    float n2 = fbm(auroraUv * 1.35 - vec2(t * 0.055, t * 0.065) + vec2(n1 * 0.85));
    float auroraMask = smoothstep(0.22, 0.86, n2);

    vec3 cSapphire = vec3(0.055, 0.520, 0.880);
    vec3 cCyan = vec3(0.220, 0.741, 0.973);
    vec3 cIndigo = vec3(0.365, 0.380, 0.920);
    vec3 auroraCol = mix(cIndigo, cSapphire, n1);
    auroraCol = mix(auroraCol, cCyan, smoothstep(0.52, 0.90, n2));
    col += auroraCol * auroraMask * 0.165 * uIntensity;

    // Glass-refraction halos behind floating Top Bar & Bottom Capsule Dock
    float dockHalo = exp(-length(vec2((uv.x - 0.5 - sin(t * 0.35) * 0.08) * 1.4, (uv.y - 0.96) * 3.2)) * 2.6);
    float topHalo = exp(-length(vec2((uv.x - 0.5 + cos(t * 0.28) * 0.08) * 1.5, (uv.y - 0.04) * 3.6)) * 2.8);
    col += cSapphire * dockHalo * 0.16 * uIntensity;
    col += cCyan * topHalo * 0.115 * uIntensity;

    // 3. Precision Engineering Micro-Grid (illuminated around cursor & shockwave)
    vec2 gridP = (pWarped - parallax * 0.025) * 26.0;
    vec2 gridCell = abs(fract(gridP - 0.5) - 0.5);
    float gridLine = 1.0 - smoothstep(0.0, px * 28.0, min(gridCell.x, gridCell.y));
    float gridVis = 0.020 + 0.115 * ptrField + 0.22 * shockWave;
    col += vec3(0.38, 0.78, 0.98) * gridLine * gridVis * uIntensity;

    // 4. Preset-Specific Primary Motion Field
    if (uPreset < 0.5) {
        // PRESET 0: Quantum Voxel Topography (Harmonic Ribbons + Photon Pulses)
        vec2 deflect = (toPtr / max(ptrDist, 0.04)) * ptrField * 0.032;
        vec2 wp = pWarped + deflect - parallax * 0.055;

        for (int i = 0; i < 9; i++) {
            float fi = float(i);
            float normI = fi / 8.0;
            float baseY = -0.22 + normI * 0.44 - wp.x * 0.09;
            float w1 = sin(wp.x * 3.4 + t * 0.62 + fi * 0.36) * 0.058;
            float w2 = cos(wp.x * 6.8 - t * 0.44 + fi * 0.24) * 0.024;
            float w3 = sin(wp.x * 1.9 - t * 0.28 + n1 * 2.2) * 0.030;
            float curveY = baseY + w1 + w2 + w3;

            float dy = abs(wp.y - curveY);
            float lineCore = 1.0 - smoothstep(0.0, px * 2.1, dy);
            float lineGlow = exp(-dy * 95.0);

            // Traveling optical photon pulse along each ribbon
            float dir = mod(fi, 2.0) < 0.5 ? 1.0 : -1.0;
            float packetPos = fract(wp.x * 0.42 - dir * t * (0.16 + 0.02 * mod(fi, 3.0)) + fi * 0.19);
            float packet = exp(-abs(packetPos - 0.5) * 26.0);

            float edgeFade = smoothstep(0.0, 0.14, uv.x) * smoothstep(1.0, 0.86, uv.x);
            vec3 rCol = mix(cCyan, cIndigo, normI);
            vec3 pulseCol = vec3(0.75, 0.96, 1.00);

            float strength = (0.32 + 0.68 * sin(normI * 3.14159)) * edgeFade;
            col += rCol * (lineCore * 0.34 + lineGlow * 0.085) * strength * uIntensity;
            col += pulseCol * (lineCore * 0.85 + lineGlow * 0.28) * packet * strength * uIntensity;
        }
    } else if (uPreset < 1.5) {
        // PRESET 1: Cyber Architectural Horizon Grid
        float horizonY = -0.04;
        float gy = pWarped.y - horizonY;
        float horizonGlow = exp(-abs(gy) * 16.0);
        col += mix(cIndigo, cCyan, 0.6) * horizonGlow * 0.24 * uIntensity;

        if (gy > 0.005) {
            float depth = 0.22 / gy;
            vec2 proj = vec2(pWarped.x * depth - parallax.x * 0.4, depth + t * 0.75);
            vec2 pCell = abs(fract(proj) - 0.5);
            float pLineX = 1.0 - smoothstep(0.0, 0.035 * gy * 6.0 + 0.008, pCell.x);
            float pLineY = 1.0 - smoothstep(0.0, 0.035 + 0.01, pCell.y);
            float pMask = max(pLineX, pLineY) * smoothstep(0.005, 0.14, gy) * smoothstep(0.55, 0.08, gy);
            float dataPulse = 0.55 + 0.45 * sin(proj.y * 1.8 - t * 2.4);
            col += mix(cSapphire, cCyan, dataPulse) * pMask * 0.34 * uIntensity;
        }
    } else {
        // PRESET 2: Executive Silk Aurora Waves
        for (int i = 0; i < 4; i++) {
            float fi = float(i);
            float curtain = sin(pWarped.x * (2.2 + fi * 0.6) + t * (0.35 + fi * 0.08) + n2 * 2.6);
            float band = exp(-abs(pWarped.y - curtain * 0.18 + (fi - 1.5) * 0.08) * 8.5);
            vec3 sCol = mix(cSapphire, mix(cCyan, cIndigo, fi / 3.0), 0.5 + 0.5 * sin(t * 0.2 + fi));
            col += sCol * band * 0.11 * uIntensity;
        }
    }

    // 5. Three Parallax Depth Planes of Floating Quantum Voxels
    vec3 voxFar = renderVoxelPlane(
        pWarped - parallax * 0.030,
        18.0, t * 0.65, 1.1, px, ptr - parallax * 0.030, uInteractive
    );
    vec3 voxMid = renderVoxelPlane(
        pWarped - parallax * 0.065,
        12.0, t * 0.85, 2.7, px, ptr - parallax * 0.065, uInteractive
    );
    vec3 voxNear = renderVoxelPlane(
        pWarped - parallax * 0.110,
        7.8, t * 1.05, 4.3, px, ptr - parallax * 0.110, uInteractive
    );
    col += (voxFar * 0.40 + voxMid * 0.68 + voxNear * 0.92) * 0.52 * uIntensity;

    // 6. Soft Interactive Cursor Quantum Halo & Coloured Shockwave Illumination
    col += mix(cSapphire, cCyan, 0.65) * ptrField * 0.075 * uIntensity;
    col += mix(uShockColor, vec3(0.82, 0.97, 1.0), 0.35) * shockWave * 0.58 * uIntensity;

    // Subtle cinematic vignette & dithering against 8-bit banding
    float vig = 1.0 - dot(p * 0.62, p * 0.62) * 0.42;
    col *= clamp(vig, 0.55, 1.0);
    float dither = (hash21(uv * uResolution + fract(uTime)) - 0.5) / 255.0;
    col = clamp(col + vec3(dither), 0.0, 1.0);

    float outAlpha = cogl_color_in.a;
    cogl_color_out = vec4(col * outAlpha, outAlpha);
`;

const PRESET_TO_INDEX = {
    'quantum-topography': 0.0,
    'cyber-horizon': 1.0,
    'silk-aurora': 2.0,
};

function createWallpaperEffectClass() {
    if (USE_CLUTTER_SHADER_EFFECT) {
        return GObject.registerClass({
            GTypeName: 'VoxelLiveWallpaperClutterShader',
        }, class VoxelLiveWallpaperClutterShader extends Clutter.ShaderEffect {
            _init() {
                super._init({shader_type: Clutter.ShaderType.FRAGMENT_SHADER});
                this._state = null;
            }

            vfunc_get_static_snippet() {
                const snippet = Cogl.Snippet.new(
                    Cogl.SnippetHook.FRAGMENT,
                    FRAGMENT_DECLARATIONS,
                    null
                );
                snippet.set_replace(FRAGMENT_MAIN);
                return snippet;
            }

            setStateRef(state) {
                this._state = state;
            }

            vfunc_paint_target(...params) {
                if (this._state)
                    this._uploadUniforms(this._state);
                super.vfunc_paint_target(...params);
            }

            _uploadUniforms(s) {
                this.set_uniform_float('uTime', 1, [s.time]);
                this.set_uniform_float('uResolution', 2, [s.width, s.height]);
                this.set_uniform_float('uPointer', 2, [s.pointerX, s.pointerY]);
                this.set_uniform_float('uShockPos', 2, [s.shockX, s.shockY]);
                this.set_uniform_float('uShockTime', 1, [s.shockTime]);
                this.set_uniform_float('uShockColor', 3, s.shockColor);
                this.set_uniform_float('uSpeed', 1, [s.speed]);
                this.set_uniform_float('uIntensity', 1, [s.intensity]);
                this.set_uniform_float('uInteractive', 1, [s.interactive]);
                this.set_uniform_float('uPreset', 1, [s.preset]);
            }
        });
    }

    return GObject.registerClass({
        GTypeName: 'VoxelLiveWallpaperGLSLEffect',
    }, class VoxelLiveWallpaperGLSLEffect extends Shell.GLSLEffect {
        _init() {
            super._init();
            this._state = null;
            this._locs = {
                uTime: this.get_uniform_location('uTime'),
                uResolution: this.get_uniform_location('uResolution'),
                uPointer: this.get_uniform_location('uPointer'),
                uShockPos: this.get_uniform_location('uShockPos'),
                uShockTime: this.get_uniform_location('uShockTime'),
                uShockColor: this.get_uniform_location('uShockColor'),
                uSpeed: this.get_uniform_location('uSpeed'),
                uIntensity: this.get_uniform_location('uIntensity'),
                uInteractive: this.get_uniform_location('uInteractive'),
                uPreset: this.get_uniform_location('uPreset'),
            };
        }

        vfunc_build_pipeline() {
            const hook = Cogl.SnippetHook
                ? Cogl.SnippetHook.FRAGMENT
                : Shell.SnippetHook.FRAGMENT;
            this.add_glsl_snippet(hook, FRAGMENT_DECLARATIONS, FRAGMENT_MAIN, true);
        }

        setStateRef(state) {
            this._state = state;
        }

        _setUniform(loc, components, values) {
            if (loc !== null && loc !== undefined && loc >= 0)
                this.set_uniform_float(loc, components, values);
        }

        vfunc_paint_target(...params) {
            const s = this._state;
            if (s) {
                this._setUniform(this._locs.uTime, 1, [s.time]);
                this._setUniform(this._locs.uResolution, 2, [s.width, s.height]);
                this._setUniform(this._locs.uPointer, 2, [s.pointerX, s.pointerY]);
                this._setUniform(this._locs.uShockPos, 2, [s.shockX, s.shockY]);
                this._setUniform(this._locs.uShockTime, 1, [s.shockTime]);
                this._setUniform(this._locs.uShockColor, 3, s.shockColor);
                this._setUniform(this._locs.uSpeed, 1, [s.speed]);
                this._setUniform(this._locs.uIntensity, 1, [s.intensity]);
                this._setUniform(this._locs.uInteractive, 1, [s.interactive]);
                this._setUniform(this._locs.uPreset, 1, [s.preset]);
            }
            super.vfunc_paint_target(...params);
        }
    });
}

const QuantumWallpaperEffect = createWallpaperEffectClass();

export class LiveWallpaperManager {
    constructor(settings) {
        this._settings = settings;
        this._surfaces = [];
        this._signals = [];
        this._frameTimerId = 0;
        this._currentIntervalMs = 0;
        this._evalDebounceId = 0;

        this._startTimeUs = GLib.get_monotonic_time();
        this._lastTickUs = this._startTimeUs;
        this._lastPointerX = -1;
        this._lastPointerY = -1;
        this._lastPointerMoveUs = this._startTimeUs;

        this._onBattery = false;
        this._upowerProxy = null;
        this._upowerSignalId = 0;
        this._cancellable = new Gio.Cancellable();

        this._initUPowerMonitor();

        this._connect(Main.layoutManager, 'monitors-changed', () => {
            this._rebuildSurfaces();
            this._schedulePauseEvaluation();
        });

        // Window & workspace occlusion signals
        this._connect(global.display, 'in-fullscreen-changed', () => this._schedulePauseEvaluation());
        this._connect(global.display, 'restacked', () => this._schedulePauseEvaluation());

        if (global.window_manager) {
            for (const sig of ['switch-workspace', 'minimize', 'unminimize', 'size-changed', 'map', 'destroy']) {
                this._connect(global.window_manager, sig, () => this._schedulePauseEvaluation());
            }
        }

        if (Main.overview) {
            this._connect(Main.overview, 'showing', () => this._schedulePauseEvaluation());
            this._connect(Main.overview, 'hidden', () => this._schedulePauseEvaluation());
        }

        if (Main.screenShield) {
            this._connect(Main.screenShield, 'active-changed', () => this._schedulePauseEvaluation());
        }

        // Non-intrusive desktop click ripple observer (never consumes events)
        this._connect(global.stage, 'captured-event', (_stage, event) => {
            if (event.type() === Clutter.EventType.BUTTON_PRESS && event.get_button() === 1) {
                this._onStagePrimaryClick(event);
            }
            return Clutter.EVENT_PROPAGATE;
        });

        for (const key of [
            'live-wallpaper-enabled',
            'wallpaper-preset',
            'wallpaper-speed',
            'wallpaper-intensity',
            'wallpaper-interactive',
            'wallpaper-pause-on-battery',
            'wallpaper-pause-maximized',
            'wallpaper-primary-only',
            'wallpaper-fps',
            'wallpaper-smart-pause',
        ]) {
            this._connect(this._settings, `changed::${key}`, () => this._onSettingsChanged(key));
        }

        this._onSettingsChanged('init');
    }

    destroy() {
        this._cancellable?.cancel();
        this._cancellable = null;

        if (this._upowerProxy && this._upowerSignalId) {
            try {
                this._upowerProxy.disconnect(this._upowerSignalId);
            } catch (_e) {
                // Ignore
            }
        }
        this._upowerSignalId = 0;
        this._upowerProxy = null;

        if (this._evalDebounceId) {
            GLib.source_remove(this._evalDebounceId);
            this._evalDebounceId = 0;
        }

        this._stopFrameLoop();
        this._destroySurfaces();

        for (const {obj, id} of this._signals) {
            try {
                obj.disconnect(id);
            } catch (_e) {
                // Already finalized
            }
        }
        this._signals = [];
        this._settings = null;
    }

    _initUPowerMonitor() {
        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SYSTEM,
            Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES,
            null,
            'org.freedesktop.UPower',
            '/org/freedesktop/UPower',
            'org.freedesktop.UPower',
            this._cancellable,
            (_source, res) => {
                try {
                    const proxy = Gio.DBusProxy.new_for_bus_finish(res);
                    if (!this._settings)
                        return;

                    this._upowerProxy = proxy;
                    const syncBattery = () => {
                        const v = proxy.get_cached_property('OnBattery');
                        const onBat = v ? v.get_boolean() : false;
                        if (this._onBattery !== onBat) {
                            this._onBattery = onBat;
                            this._onPowerSourceChanged();
                        }
                    };

                    this._upowerSignalId = proxy.connect('g-properties-changed', () => {
                        syncBattery();
                    });
                    syncBattery();
                } catch (_err) {
                    // System without UPower daemon: default to AC behavior
                }
            }
        );
    }

    _shouldDisableSurfaces() {
        if (!this._settings?.get_boolean('live-wallpaper-enabled'))
            return true;
        if (this._settings.get_boolean('wallpaper-pause-on-battery') && this._onBattery)
            return true;
        return false;
    }

    _onPowerSourceChanged() {
        if (!this._settings)
            return;

        if (this._shouldDisableSurfaces()) {
            // Free 100% of GPU offscreen FBOs & stop all shader wakeups while on battery
            this._stopFrameLoop();
            this._destroySurfaces();
        } else {
            this._rebuildSurfaces();
            this._evaluatePauseState();
        }
    }

    triggerShockwave(stageX, stageY, rgbTuple = [56, 189, 248]) {
        if (this._shouldDisableSurfaces() || this._surfaces.length === 0)
            return;
        if (!this._settings?.get_boolean('wallpaper-interactive'))
            return;

        const normColor = [
            Math.max(0, Math.min(1, (rgbTuple[0] ?? 56) / 255)),
            Math.max(0, Math.min(1, (rgbTuple[1] ?? 189) / 255)),
            Math.max(0, Math.min(1, (rgbTuple[2] ?? 248) / 255)),
        ];

        const nowUs = GLib.get_monotonic_time();
        this._lastPointerMoveUs = nowUs;

        for (const surf of this._surfaces) {
            if (surf.occluded)
                continue;
            const {monitor, state} = surf;
            if (stageX >= monitor.x - 40 && stageX <= monitor.x + monitor.width + 40 &&
                stageY >= monitor.y - 40 && stageY <= monitor.y + monitor.height + 40) {
                state.shockX = Math.max(0.0, Math.min(1.0, (stageX - monitor.x) / Math.max(1, monitor.width)));
                state.shockY = Math.max(0.0, Math.min(1.0, (stageY - monitor.y) / Math.max(1, monitor.height)));
                state.shockStartUs = nowUs;
                state.shockTime = 0.001;
                state.shockColor = normColor;
                surf.effect.queue_repaint();
            }
        }

        this._evaluatePauseState();
    }

    _connect(obj, signal, callback) {
        if (!obj?.connect)
            return;
        const id = obj.connect(signal, callback);
        this._signals.push({obj, id});
    }

    _onStagePrimaryClick(event) {
        if (this._shouldDisableSurfaces() ||
            !this._settings?.get_boolean('wallpaper-interactive') ||
            Main.overview?.visible)
            return;

        const [x, y] = event.get_coords();
        const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        if (!picked)
            return;

        const isBackgroundActor = picked instanceof Meta.BackgroundActor ||
            picked === Main.layoutManager._backgroundGroup ||
            picked === global.stage;
        const windowActor = picked.get_meta_window ? picked : picked.meta_window ? picked : null;
        const metaWin = windowActor?.get_meta_window?.() ?? windowActor?.meta_window ?? null;
        const isDesktopIconsWin = metaWin?.get_window_type?.() === Meta.WindowType.DESKTOP;

        if (isBackgroundActor || isDesktopIconsWin)
            this.triggerShockwave(x, y, [56, 189, 248]);
    }

    _onSettingsChanged(changedKey) {
        if (!this._settings)
            return;

        if (this._shouldDisableSurfaces()) {
            this._stopFrameLoop();
            this._destroySurfaces();
            return;
        }

        if (this._surfaces.length === 0 || changedKey === 'wallpaper-primary-only') {
            this._rebuildSurfaces();
        }

        if (changedKey === 'wallpaper-fps' && this._frameTimerId) {
            this._stopFrameLoop();
        }

        this._syncStaticUniforms();
        this._evaluatePauseState();
    }

    _syncStaticUniforms() {
        const presetStr = this._settings.get_string('wallpaper-preset');
        const presetIdx = PRESET_TO_INDEX[presetStr] ?? 0.0;
        const speed = this._settings.get_double('wallpaper-speed');
        const intensity = this._settings.get_double('wallpaper-intensity');
        const interactive = this._settings.get_boolean('wallpaper-interactive') ? 1.0 : 0.0;

        for (const surf of this._surfaces) {
            surf.state.preset = presetIdx;
            surf.state.speed = speed;
            surf.state.intensity = intensity;
            surf.state.interactive = interactive;
            if (!surf.occluded)
                surf.effect.queue_repaint();
        }
    }

    _rebuildSurfaces() {
        this._destroySurfaces();

        if (this._shouldDisableSurfaces())
            return;

        const bgGroup = Main.layoutManager?._backgroundGroup;
        const allMonitors = Main.layoutManager?.monitors ?? [];
        if (!bgGroup || allMonitors.length === 0)
            return;

        const primaryOnly = this._settings.get_boolean('wallpaper-primary-only');
        const primaryIndex = Main.layoutManager.primaryIndex ?? 0;
        const targetMonitors = primaryOnly
            ? allMonitors.filter(m => m.index === primaryIndex)
            : allMonitors;
        const monitors = targetMonitors.length > 0 ? targetMonitors : [allMonitors[0]];

        const presetIdx = PRESET_TO_INDEX[this._settings.get_string('wallpaper-preset')] ?? 0.0;
        const speed = this._settings.get_double('wallpaper-speed');
        const intensity = this._settings.get_double('wallpaper-intensity');
        const interactive = this._settings.get_boolean('wallpaper-interactive') ? 1.0 : 0.0;

        for (const monitor of monitors) {
            const state = {
                time: 0.0,
                width: Math.max(1, monitor.width),
                height: Math.max(1, monitor.height),
                pointerX: 0.5,
                pointerY: 0.5,
                targetPointerX: 0.5,
                targetPointerY: 0.5,
                shockX: 0.5,
                shockY: 0.92,
                shockStartUs: 0,
                shockTime: 99.0,
                shockColor: [0.220, 0.741, 0.973],
                speed,
                intensity,
                interactive,
                preset: presetIdx,
            };

            const actor = new St.Widget({
                name: `voxel-live-wallpaper-${monitor.index}`,
                reactive: false,
                can_focus: false,
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
                style: 'background-color: #070a11;',
            });

            const effect = new QuantumWallpaperEffect();
            effect.setStateRef(state);
            actor.add_effect_with_name('voxel-live-wallpaper-shader', effect);

            bgGroup.add_child(actor);
            this._surfaces.push({monitor, actor, effect, state, occluded: false});
        }
    }

    _destroySurfaces() {
        for (const {actor} of this._surfaces) {
            try {
                actor.remove_effect_by_name('voxel-live-wallpaper-shader');
                actor.destroy();
            } catch (_e) {
                // Already destroyed
            }
        }
        this._surfaces = [];
    }

    _schedulePauseEvaluation() {
        if (this._evalDebounceId || !this._settings)
            return;

        this._evalDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 110, () => {
            this._evalDebounceId = 0;
            this._evaluatePauseState();
            return GLib.SOURCE_REMOVE;
        });
    }

    _isMonitorOccluded(monitorIndex) {
        if (!this._settings)
            return false;

        if (Main.overview?.visible)
            return false;

        if (this._settings.get_boolean('wallpaper-smart-pause') &&
            global.display.get_monitor_in_fullscreen(monitorIndex)) {
            return true;
        }

        if (!this._settings.get_boolean('wallpaper-pause-maximized'))
            return false;

        const activeWs = global.workspace_manager?.get_active_workspace?.();
        if (!activeWs)
            return false;

        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
        const workAreaPixels = Math.max(1, workArea.width * workArea.height);

        const windows = activeWs.list_windows();
        for (const win of windows) {
            if (!win || win.minimized)
                continue;
            if (win.get_monitor() !== monitorIndex)
                continue;
            if (win.get_window_type() !== Meta.WindowType.NORMAL)
                continue;
            if (win.showing_on_its_workspace && !win.showing_on_its_workspace())
                continue;

            const isMax = win.is_maximized
                ? win.is_maximized()
                : (win.get_maximized?.() === Meta.MaximizeFlags.BOTH);
            if (isMax || win.fullscreen)
                return true;

            const rect = win.get_frame_rect();
            if (rect.width * rect.height >= workAreaPixels * OCCLUSION_AREA_RATIO)
                return true;
        }

        return false;
    }

    _evaluatePauseState() {
        if (this._shouldDisableSurfaces() || this._surfaces.length === 0) {
            this._stopFrameLoop();
            return;
        }

        if (Main.screenShield?.active) {
            this._stopFrameLoop();
            return;
        }

        let anyVisibleSurface = false;
        for (const surf of this._surfaces) {
            surf.occluded = this._isMonitorOccluded(surf.monitor.index);
            if (!surf.occluded)
                anyVisibleSurface = true;
        }

        if (!anyVisibleSurface)
            this._stopFrameLoop();
        else
            this._ensureFrameLoop();
    }

    _computeTargetIntervalMs(nowUs) {
        const configuredFps = Math.max(15, Math.min(120, this._settings?.get_int('wallpaper-fps') ?? 30));
        const hasActiveShock = this._surfaces.some(s => !s.occluded && s.state.shockStartUs > 0);
        const pointerRecentlyMoved = (nowUs - this._lastPointerMoveUs) < IDLE_CURSOR_COAST_US;

        const effectiveFps = (hasActiveShock || pointerRecentlyMoved)
            ? configuredFps
            : Math.min(configuredFps, 20);

        return Math.max(8, Math.round(1000 / effectiveFps));
    }

    _ensureFrameLoop() {
        const nowUs = GLib.get_monotonic_time();
        const desiredIntervalMs = this._computeTargetIntervalMs(nowUs);

        if (this._frameTimerId && this._currentIntervalMs === desiredIntervalMs)
            return;

        this._stopFrameLoop();
        this._currentIntervalMs = desiredIntervalMs;
        this._lastTickUs = nowUs;

        this._frameTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, desiredIntervalMs, () => {
            if (!this._settings || this._surfaces.length === 0) {
                this._frameTimerId = 0;
                this._currentIntervalMs = 0;
                return GLib.SOURCE_REMOVE;
            }

            const tickUs = GLib.get_monotonic_time();
            const dtSec = Math.min(0.12, Math.max(0.004, (tickUs - this._lastTickUs) / 1000000.0));
            this._lastTickUs = tickUs;

            this._onFrameTick(tickUs, dtSec);

            const nextIntervalMs = this._computeTargetIntervalMs(tickUs);
            if (nextIntervalMs !== this._currentIntervalMs) {
                this._frameTimerId = 0;
                this._currentIntervalMs = 0;
                this._ensureFrameLoop();
                return GLib.SOURCE_REMOVE;
            }

            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopFrameLoop() {
        if (this._frameTimerId) {
            GLib.source_remove(this._frameTimerId);
            this._frameTimerId = 0;
        }
        this._currentIntervalMs = 0;
    }

    _onFrameTick(nowUs, dtSec) {
        const elapsedSec = ((nowUs - this._startTimeUs) / 1000000.0) % 7200.0;
        const [ptrStageX, ptrStageY] = global.get_pointer();

        if (ptrStageX !== this._lastPointerX || ptrStageY !== this._lastPointerY) {
            this._lastPointerX = ptrStageX;
            this._lastPointerY = ptrStageY;
            this._lastPointerMoveUs = nowUs;
        }

        const interactive = this._settings?.get_boolean('wallpaper-interactive') ?? true;
        const smoothAlpha = 1.0 - Math.exp(-dtSec * 8.5);

        for (const surf of this._surfaces) {
            if (surf.occluded)
                continue;

            const {monitor, effect, state} = surf;
            state.time = elapsedSec;

            if (interactive) {
                const rawNx = (ptrStageX - monitor.x) / Math.max(1, monitor.width);
                const rawNy = (ptrStageY - monitor.y) / Math.max(1, monitor.height);
                state.targetPointerX = Math.max(0.0, Math.min(1.0, rawNx));
                state.targetPointerY = Math.max(0.0, Math.min(1.0, rawNy));
                state.pointerX += (state.targetPointerX - state.pointerX) * smoothAlpha;
                state.pointerY += (state.targetPointerY - state.pointerY) * smoothAlpha;
            }

            if (state.shockStartUs > 0) {
                state.shockTime = (nowUs - state.shockStartUs) / 1000000.0;
                if (state.shockTime > 2.6) {
                    state.shockStartUs = 0;
                    state.shockTime = 99.0;
                }
            }

            effect.queue_repaint();
        }
    }
}
