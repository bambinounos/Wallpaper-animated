import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {IconPaletteExtractor} from './iconPalette.js';
import {LiveWallpaperManager} from './liveWallpaper.js';

const MAX_ACTIVE_PARTICLES = 180;
const VOXEL_SIZES = [4, 5, 6, 7, 8];

export default class VoxelDockFxExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._paletteExtractor = new IconPaletteExtractor();
        this._liveWallpaper = new LiveWallpaperManager(this._settings);

        this._globalSignals = [];
        this._trackedButtons = new Map();
        this._trackedBoxes = new Map();
        this._styledDocks = new Set();
        this._activeParticles = new Set();
        this._pendingTimeouts = new Set();

        // Watch global container mutations so docks created before or after us are hooked
        this._connectGlobal(Main.uiGroup, 'child-added', (_container, actor) => {
            this._inspectTopLevelActor(actor);
        });

        if (Main.extensionManager) {
            this._connectGlobal(Main.extensionManager, 'extension-state-changed', () => {
                this._scheduleRescan(120);
            });
        }

        this._connectGlobal(this._settings, 'changed::glass-capsule-dock', () => {
            this._refreshDockStyling();
        });

        this._connectGlobal(this._settings, 'changed::top-bar-voxels', () => {
            this._syncTopBarBindings();
        });

        // Initial scan + delayed rescan for asynchronous dock startup
        this._scanAllDocks();
        this._syncTopBarBindings();
        this._scheduleRescan(300);
        this._scheduleRescan(1200);
    }

    disable() {
        for (const id of this._pendingTimeouts)
            GLib.source_remove(id);
        this._pendingTimeouts.clear();

        for (const {obj, id} of this._globalSignals) {
            try {
                obj.disconnect(id);
            } catch (_e) {
                // Actor may already be disposed
            }
        }
        this._globalSignals = [];

        for (const [box, ids] of this._trackedBoxes.entries()) {
            for (const id of ids) {
                try {
                    box.disconnect(id);
                } catch (_e) {
                    // Already disposed
                }
            }
        }
        this._trackedBoxes.clear();

        for (const [button, state] of this._trackedButtons.entries()) {
            this._cleanupButtonState(button, state);
        }
        this._trackedButtons.clear();

        this._removeAllDockStyling();

        for (const particle of [...this._activeParticles]) {
            this._destroyParticle(particle);
        }
        this._activeParticles.clear();

        this._liveWallpaper?.destroy();
        this._liveWallpaper = null;
        this._paletteExtractor?.destroy();
        this._paletteExtractor = null;
        this._settings = null;
    }

    _connectGlobal(obj, signal, callback) {
        const id = obj.connect(signal, callback);
        this._globalSignals.push({obj, id});
    }

    _scheduleRescan(delayMs) {
        const timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._pendingTimeouts.delete(timeoutId);
            this._scanAllDocks();
            this._syncTopBarBindings();
            return GLib.SOURCE_REMOVE;
        });
        this._pendingTimeouts.add(timeoutId);
    }

    _scanAllDocks() {
        // 1. Hook stock Overview Dash if present
        if (Main.overview?.dash)
            this._hookDashWidget(Main.overview.dash, null);

        // 2. Hook all Ubuntu Dock / Dash to Dock instances across monitors
        for (const child of Main.uiGroup.get_children())
            this._inspectTopLevelActor(child);
    }

    _inspectTopLevelActor(actor) {
        if (!actor)
            return;

        const name = actor.get_name?.() || '';
        if (name === 'dashtodockContainer') {
            const dash = actor.dash ?? this._findDescendantByName(actor, 'dash', 5);
            if (dash)
                this._hookDashWidget(dash, actor);
            else
                this._scheduleRescan(200);
            return;
        }

        // Handle wrapper groups inside uiGroup
        if (actor.get_n_children?.() > 0 && name !== 'panelBox') {
            for (const sub of actor.get_children()) {
                if (sub.get_name?.() === 'dashtodockContainer') {
                    const dash = sub.dash ?? this._findDescendantByName(sub, 'dash', 5);
                    if (dash)
                        this._hookDashWidget(dash, sub);
                }
            }
        }
    }

    _findDescendantByName(root, targetName, maxDepth) {
        if (!root || maxDepth < 0)
            return null;
        if (root.get_name?.() === targetName)
            return root;
        const children = root.get_children?.() ?? [];
        for (const child of children) {
            const match = this._findDescendantByName(child, targetName, maxDepth - 1);
            if (match)
                return match;
        }
        return null;
    }

    _hookDashWidget(dash, dockContainer) {
        if (!dash)
            return;

        if (dockContainer) {
            this._styledDocks.add({dockContainer, dash});
            this._applyDockStylingToPair(dockContainer, dash);
        }

        const box = dash._box;
        if (box && !this._trackedBoxes.has(box)) {
            const addedId = box.connect('child-added', (_b, itemActor) => {
                this._hookDashItemContainer(itemActor);
            });
            const destroyId = box.connect('destroy', () => {
                this._trackedBoxes.delete(box);
            });
            this._trackedBoxes.set(box, [addedId, destroyId]);

            for (const itemActor of box.get_children())
                this._hookDashItemContainer(itemActor);
        }

        // Hook Show Apps launcher button
        const showAppsBtn = dash.showAppsButton ?? dash._showAppsIcon?.toggleButton ?? dash._showAppsIcon;
        if (showAppsBtn)
            this._bindInteractiveActor(showAppsBtn, false);
    }

    _hookDashItemContainer(itemActor) {
        if (!itemActor)
            return;

        // DashItemContainer sets `.child` asynchronously or immediately
        const button = itemActor.child ?? itemActor;
        if (button && button !== itemActor) {
            this._bindInteractiveActor(button, false);
        } else if (itemActor.connect) {
            // Watch for child assignment if container was just created empty
            const notifyId = itemActor.connect('notify::child', () => {
                if (itemActor.child)
                    this._bindInteractiveActor(itemActor.child, false);
            });
            const destroyId = itemActor.connect('destroy', () => {
                this._trackedBoxes.delete(itemActor);
            });
            this._trackedBoxes.set(itemActor, [notifyId, destroyId]);
        }
    }

    _syncTopBarBindings() {
        const enableTop = this._settings?.get_boolean('top-bar-voxels') ?? false;

        // Unbind existing top-bar buttons if toggled off
        if (!enableTop) {
            for (const [btn, state] of [...this._trackedButtons.entries()]) {
                if (state.isTopBar) {
                    this._cleanupButtonState(btn, state);
                    this._trackedButtons.delete(btn);
                }
            }
            return;
        }

        const panelBoxes = [
            Main.panel?._leftBox,
            Main.panel?._centerBox,
            Main.panel?._rightBox,
        ];
        for (const pBox of panelBoxes) {
            if (!pBox)
                continue;
            if (!this._trackedBoxes.has(pBox)) {
                const addedId = pBox.connect('child-added', (_b, container) => {
                    const target = container.first_child ?? container;
                    if (this._settings?.get_boolean('top-bar-voxels'))
                        this._bindInteractiveActor(target, true);
                });
                const destroyId = pBox.connect('destroy', () => {
                    this._trackedBoxes.delete(pBox);
                });
                this._trackedBoxes.set(pBox, [addedId, destroyId]);
            }
            for (const container of pBox.get_children()) {
                const target = container.first_child ?? container;
                this._bindInteractiveActor(target, true);
            }
        }
    }

    _applyDockStylingToPair(dockContainer, dash) {
        const enabled = this._settings?.get_boolean('glass-capsule-dock') ?? true;
        const bg = dash?._background;
        if (enabled) {
            dockContainer.add_style_class_name?.('voxel-glass-capsule');
            bg?.add_style_class_name?.('voxel-glass-bg');
        } else {
            dockContainer.remove_style_class_name?.('voxel-glass-capsule');
            bg?.remove_style_class_name?.('voxel-glass-bg');
        }
    }

    _refreshDockStyling() {
        for (const pair of [...this._styledDocks]) {
            if (!pair.dockContainer || !pair.dash) {
                this._styledDocks.delete(pair);
                continue;
            }
            this._applyDockStylingToPair(pair.dockContainer, pair.dash);
        }
    }

    _removeAllDockStyling() {
        for (const {dockContainer, dash} of this._styledDocks) {
            try {
                dockContainer?.remove_style_class_name?.('voxel-glass-capsule');
                dash?._background?.remove_style_class_name?.('voxel-glass-bg');
            } catch (_e) {
                // Already destroyed
            }
        }
        this._styledDocks.clear();
    }

    _bindInteractiveActor(button, isTopBar) {
        if (!button || this._trackedButtons.has(button) || !button.connect)
            return;

        if (button.set_track_hover && !button.get_track_hover?.())
            button.set_track_hover(true);

        const state = {
            isTopBar,
            wasHovered: Boolean(button.hover),
            lastBurstUs: 0,
            hoverId: 0,
            leaveId: 0,
            destroyId: 0,
        };

        state.hoverId = button.connect('notify::hover', () => {
            const isHovered = Boolean(button.hover);
            if (isHovered && !state.wasHovered) {
                state.wasHovered = true;
                this._onIconHoverEnter(button, state);
            } else if (!isHovered && state.wasHovered) {
                state.wasHovered = false;
                this._onIconHoverLeave(button, state);
            }
        });

        state.leaveId = button.connect('leave-event', () => {
            if (state.wasHovered) {
                state.wasHovered = false;
                this._onIconHoverLeave(button, state);
            }
            return Clutter.EVENT_PROPAGATE;
        });

        state.destroyId = button.connect('destroy', () => {
            this._trackedButtons.delete(button);
        });

        this._trackedButtons.set(button, state);
    }

    _cleanupButtonState(button, state) {
        try {
            if (state.hoverId)
                button.disconnect(state.hoverId);
            if (state.leaveId)
                button.disconnect(state.leaveId);
            if (state.destroyId)
                button.disconnect(state.destroyId);
            const target = this._resolveVisualTarget(button);
            if (target) {
                target.remove_all_transitions?.();
                target.set_scale?.(1.0, 1.0);
                target.translation_y = 0;
            }
        } catch (_e) {
            // Actor already finalized
        }
    }

    _resolveVisualTarget(button) {
        return this._findStIcon(button) ?? button.get_first_child?.() ?? button;
    }

    _findStIcon(root, depth = 0) {
        if (!root || depth > 5)
            return null;
        if (root instanceof St.Icon)
            return root;
        if (root._delegate?.icon?.icon instanceof St.Icon)
            return root._delegate.icon.icon;
        const children = root.get_children?.() ?? [];
        for (const child of children) {
            const found = this._findStIcon(child, depth + 1);
            if (found)
                return found;
        }
        return null;
    }

    _onIconHoverEnter(button, state) {
        if (state.isTopBar || !this._settings?.get_boolean('hover-magnification'))
            return;

        const target = this._resolveVisualTarget(button);
        if (!target || !target.mapped)
            return;

        target.set_pivot_point(0.5, 0.5);
        target.ease({
            scale_x: 1.18,
            scale_y: 1.18,
            translation_y: -6,
            duration: 175,
            mode: Clutter.AnimationMode.EASE_OUT_BACK,
        });
    }

    _onIconHoverLeave(button, state) {
        if (!this._settings)
            return;

        if (!state.isTopBar) {
            const target = this._resolveVisualTarget(button);
            if (target) {
                target.set_pivot_point(0.5, 0.5);
                target.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    translation_y: 0,
                    duration: 210,
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                });
            }
        }

        if (!button.mapped || !button.visible)
            return;

        const nowUs = GLib.get_monotonic_time();
        const cooldownUs = this._settings.get_int('cooldown-ms') * 1000;
        if (nowUs - state.lastBurstUs < cooldownUs)
            return;

        state.lastBurstUs = nowUs;
        this._spawnVoxelBurst(button, state.isTopBar);
    }

    _spawnVoxelBurst(button, isTopBar) {
        const stIcon = this._findStIcon(button);
        const anchor = stIcon ?? button;
        if (!anchor.mapped)
            return;

        const [stageX, stageY] = anchor.get_transformed_position();
        const [rawW, rawH] = anchor.get_transformed_size();
        if (!rawW || !rawH || Number.isNaN(stageX) || Number.isNaN(stageY))
            return;

        const iconW = Math.max(18, Math.min(rawW, 96));
        const iconH = Math.max(18, Math.min(rawH, 96));
        const centerX = stageX + rawW * 0.5;
        const centerY = stageY + rawH * 0.5;

        const colorMode = this._settings.get_string('color-mode');
        const palette = this._paletteExtractor.getPaletteForIcon(stIcon, colorMode);

        // Emit synchronized coloured shockwave into the live GPU shader wallpaper
        this._liveWallpaper?.triggerShockwave(centerX, centerY, palette[0]);

        const baseCount = this._settings.get_int('voxel-count');
        const count = isTopBar ? Math.max(8, Math.round(baseCount * 0.55)) : baseCount;
        const duration = this._settings.get_int('duration-ms');
        const spreadRadius = this._settings.get_int('spread-radius') * (isTopBar ? 0.65 : 1.0);
        const upwardDrift = this._settings.get_int('upward-drift');
        // Top-bar icons sit near y=0, so drift downward; dock icons drift upward
        const verticalBias = isTopBar ? upwardDrift * 0.55 : -upwardDrift;

        // 1. Spawn subtle Quantum Voxel Reticle Pulse
        if (this._activeParticles.size < MAX_ACTIVE_PARTICLES) {
            const [r0, g0, b0] = palette[0];
            const retW = Math.round(iconW * 0.88);
            const retH = Math.round(iconH * 0.88);
            const reticle = new St.Widget({
                style_class: 'voxel-fx-reticle',
                reactive: false,
                can_focus: false,
                x: Math.round(centerX - retW * 0.5),
                y: Math.round(centerY - retH * 0.5),
                width: retW,
                height: retH,
                opacity: 175,
                style: `border: 1px solid rgba(${r0}, ${g0}, ${b0}, 0.72);`,
            });
            reticle.set_pivot_point(0.5, 0.5);
            Main.uiGroup.add_child(reticle);
            this._activeParticles.add(reticle);

            reticle.ease({
                scale_x: 1.36,
                scale_y: 1.36,
                opacity: 0,
                duration: Math.round(duration * 0.52),
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => this._destroyParticle(reticle),
            });
        }

        // 2. Spawn Quantized Lattice Digital Voxels
        const gridDim = Math.max(3, Math.ceil(Math.sqrt(count)));
        const latticeW = iconW * 0.82;
        const latticeH = iconH * 0.82;
        const originX = centerX - latticeW * 0.5;
        const originY = centerY - latticeH * 0.5;
        const cellW = latticeW / gridDim;
        const cellH = latticeH / gridDim;

        // Build and shuffle lattice indices so voxels peel evenly across the icon surface
        const totalCells = gridDim * gridDim;
        const cellIndices = Array.from({length: totalCells}, (_, idx) => idx);
        for (let i = totalCells - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = cellIndices[i];
            cellIndices[i] = cellIndices[j];
            cellIndices[j] = tmp;
        }

        for (let i = 0; i < count; i++) {
            if (this._activeParticles.size >= MAX_ACTIVE_PARTICLES)
                break;

            const cellIdx = cellIndices[i % totalCells];
            const gx = cellIdx % gridDim;
            const gy = Math.floor(cellIdx / gridDim);

            const size = isTopBar
                ? VOXEL_SIZES[i % 3]
                : VOXEL_SIZES[Math.floor(Math.random() * VOXEL_SIZES.length)];

            const startX = originX + (gx + 0.5) * cellW - size * 0.5;
            const startY = originY + (gy + 0.5) * cellH - size * 0.5;

            // Compute normalized radial vector from icon center through this voxel cell
            let dx = (startX + size * 0.5) - centerX;
            let dy = (startY + size * 0.5) - centerY;
            const distFromCenter = Math.hypot(dx, dy);
            const normDist = Math.min(1.0, distFromCenter / (Math.max(latticeW, latticeH) * 0.65));

            let angle;
            if (distFromCenter > 1.5)
                angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.48;
            else
                angle = Math.random() * Math.PI * 2;

            const impulse = spreadRadius * (0.50 + 0.68 * Math.random());
            // Snap destination to 2px sub-grid for authentic digital voxel precision
            const targetX = Math.round((startX + Math.cos(angle) * impulse) / 2) * 2;
            const targetY = Math.round((startY + Math.sin(angle) * impulse + verticalBias * (0.55 + 0.65 * Math.random())) / 2) * 2;

            const [r, g, b] = palette[i % palette.length];
            const specR = Math.min(255, r + 75);
            const specG = Math.min(255, g + 65);
            const glowRadius = size >= 7 ? 9 : 6;

            const voxel = new St.Widget({
                style_class: 'voxel-fx-cube',
                reactive: false,
                can_focus: false,
                x: Math.round(startX),
                y: Math.round(startY),
                width: size,
                height: size,
                opacity: 250,
                style:
                    `background-color: rgba(${r}, ${g}, ${b}, 0.92); ` +
                    `border: 1px solid rgba(${specR}, ${specG}, 255, 0.88); ` +
                    `box-shadow: 0 0 ${glowRadius}px rgba(${r}, ${g}, ${b}, 0.68);`,
            });

            voxel.set_pivot_point(0.5, 0.5);
            Main.uiGroup.add_child(voxel);
            this._activeParticles.add(voxel);

            // Outer voxels detach immediately; inner core voxels follow 15-50ms later
            const staggerDelay = Math.round((1.0 - normDist) * 42 + Math.random() * 16);
            const voxelDuration = Math.round(duration * (0.78 + 0.36 * Math.random()));
            const rotationDeg = (Math.random() < 0.5 ? -1 : 1) * (35 + Math.random() * 85);

            voxel.ease({
                x: targetX,
                y: targetY,
                scale_x: 0.15,
                scale_y: 0.15,
                rotation_angle_z: rotationDeg,
                opacity: 0,
                delay: staggerDelay,
                duration: voxelDuration,
                mode: Clutter.AnimationMode.EASE_OUT_EXPO,
                onComplete: () => this._destroyParticle(voxel),
            });
        }
    }

    _destroyParticle(actor) {
        if (!actor)
            return;
        this._activeParticles.delete(actor);
        try {
            actor.remove_all_transitions?.();
            actor.destroy();
        } catch (_e) {
            // Already destroyed
        }
    }
}
