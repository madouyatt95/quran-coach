import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ChevronDown,
    ChevronLeft,
    Eye,
    EyeOff,
    MoonStar,
    RotateCcw,
    Undo2,
    Volume2,
    VolumeX,
    X,
} from 'lucide-react';
import { formatDivineNames } from '../../lib/divineNames';
import './Tasbih3DModal.css';

export interface Tasbih3DItem {
    id: string;
    text: string;
    textFr: string;
    descFr: string;
    target: number;
    emoji?: string;
}

interface TasbihMaterialSpec {
    id: string;
    title: string;
    subtitle: string;
    accent: string;
    textTint: string;
    core: [string, string, string];
    spec: string;
    cordColor: string;
    translucent?: boolean;
    veins?: boolean;
    silverFasila?: boolean;
    goldRim?: boolean;
    sound: 'wood' | 'amber' | 'stone' | 'pearl';
}

const MATERIALS: TasbihMaterialSpec[] = [
    {
        id: 'olive',
        title: "Bois d'olivier",
        subtitle: 'Veines chaudes · Clic boisé',
        accent: '#d4a359',
        textTint: '#f4ece0',
        core: ['#c58c47', '#7b4c21', '#2c1808'],
        spec: 'rgba(255, 232, 196, 0.45)',
        cordColor: '#8f6b43',
        veins: true,
        sound: 'wood',
    },
    {
        id: 'amber',
        title: 'Ambre royal',
        subtitle: 'Translucide · Cordon rouge',
        accent: '#f0a63a',
        textTint: '#faecd6',
        core: ['#ffb84d', '#b8530b', '#3a1102'],
        spec: 'rgba(255, 240, 200, 0.78)',
        cordColor: '#b92622',
        translucent: true,
        sound: 'amber',
    },
    {
        id: 'turquoise',
        title: 'Turquoise',
        subtitle: 'Fasila argent · Pierre fine',
        accent: '#37c5c9',
        textTint: '#e3f7f7',
        core: ['#5ce1e6', '#168a94', '#062c33'],
        spec: 'rgba(220, 255, 255, 0.65)',
        cordColor: '#b5c2c6',
        silverFasila: true,
        sound: 'stone',
    },
    {
        id: 'onyx',
        title: 'Onyx & Or',
        subtitle: 'Noir profond · Reflets dorés',
        accent: '#d8b45a',
        textTint: '#f2ead9',
        core: ['#43464f', '#191a1f', '#040406'],
        spec: 'rgba(255, 226, 154, 0.72)',
        cordColor: '#c79f44',
        goldRim: true,
        sound: 'stone',
    },
    {
        id: 'jade',
        title: 'Jade émeraude',
        subtitle: 'Éclat minéral · Sérénité',
        accent: '#38c77f',
        textTint: '#e5f7ee',
        core: ['#4be296', '#0e7844', '#032917'],
        spec: 'rgba(215, 255, 235, 0.62)',
        cordColor: '#2a7d53',
        translucent: true,
        sound: 'stone',
    },
    {
        id: 'pearl',
        title: 'Perle nacrée',
        subtitle: 'Reflets irisés · Douceur',
        accent: '#e2d8c8',
        textTint: '#f7f4ee',
        core: ['#ffffff', '#c9bfb0', '#5c544a'],
        spec: 'rgba(255, 255, 255, 0.90)',
        cordColor: '#b8aa96',
        sound: 'pearl',
    },
];

const SUNNAH_STAGES: Tasbih3DItem[] = [
    { id: 'subhanallah', text: 'سُبْحَانَ اللَّه', textFr: 'SubhanAllah', descFr: 'Gloire à Allah', target: 33 },
    { id: 'alhamdulillah', text: 'الحَمْدُ لِلَّه', textFr: 'Alhamdulillah', descFr: 'Louange à Allah', target: 33 },
    { id: 'allahu_akbar', text: 'اللَّهُ أَكْبَر', textFr: 'Allahu Akbar', descFr: 'Allah est le plus Grand', target: 33 },
    {
        id: 'tahlil_grand',
        text: 'لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ، وَهُوَ عَلَىٰ كُلِّ شَيْءٍ قَدِير',
        textFr: "Lâ ilâha illAllâh wahdahu lâ sharîka lah, lahul-mulk wa lahul-hamd, wa Huwa 'alâ kulli shay'in qadîr",
        descFr: "Pour compléter la centaine après la prière",
        target: 1,
    },
];

const MAT_STORAGE_KEY = 'qc_web_tasbih_material';
const SOUND_STORAGE_KEY = 'qc_web_tasbih_sound';

let sharedAudioCtx: AudioContext | null = null;

function playBeadClick(kind: TasbihMaterialSpec['sound'], milestone: boolean) {
    try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
        if (sharedAudioCtx.state === 'suspended') void sharedAudioCtx.resume();
        const ctx = sharedAudioCtx;
        const now = ctx.currentTime;

        const baseFreq = kind === 'wood' ? 540 : kind === 'amber' ? 1150 : kind === 'pearl' ? 1420 : 940;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === 'wood' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(baseFreq * (milestone ? 1.18 : 1.0), now);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.36, now + 0.045);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(milestone ? 0.24 : 0.16, now + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + (milestone ? 0.11 : 0.055));

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.12);

        if (milestone) {
            const chime = ctx.createOscillator();
            const cGain = ctx.createGain();
            chime.type = 'sine';
            chime.frequency.setValueAtTime(880, now + 0.03);
            cGain.gain.setValueAtTime(0.001, now + 0.03);
            cGain.gain.linearRampToValueAtTime(0.09, now + 0.045);
            cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.35);
            chime.connect(cGain);
            cGain.connect(ctx.destination);
            chime.start(now + 0.03);
            chime.stop(now + 0.36);
        }
    } catch {
        // Ignore audio errors on locked contexts
    }
}

function pulseVibe(milestone: boolean) {
    try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate(milestone ? [22, 35, 26] : 10);
        }
    } catch {
        // Ignore unsupported vibration API
    }
}

export function Tasbih3DModal({
    items,
    activeId,
    counts,
    onSelectId,
    onTapId,
    onResetId,
    onUndo,
    canUndo,
    onClose,
}: {
    items: Tasbih3DItem[];
    activeId: string;
    counts: Record<string, number>;
    onSelectId: (id: string) => void;
    onTapId: (id: string) => void;
    onResetId: (id: string) => void;
    onUndo: () => void;
    canUndo: boolean;
    onClose: () => void;
}) {
    const [materialId, setMaterialId] = useState<string>(() => localStorage.getItem(MAT_STORAGE_KEY) || 'olive');
    const [soundOn, setSoundOn] = useState<boolean>(() => localStorage.getItem(SOUND_STORAGE_KEY) !== '0');
    const [sunnahMode, setSunnahMode] = useState(false);
    const [sunnahIndex, setSunnahIndex] = useState(0);
    const [sunnahStepCount, setSunnahStepCount] = useState(0);
    const [sunnahFinished, setSunnahFinished] = useState(false);
    const [mosqueMode, setMosqueMode] = useState(false);
    const [showMaterials, setShowMaterials] = useState(false);
    const [showDhikrPicker, setShowDhikrPicker] = useState(false);
    const [haloOpacity, setHaloOpacity] = useState(0);
    const [countBump, setCountBump] = useState(false);

    const material = useMemo(() => MATERIALS.find(m => m.id === materialId) ?? MATERIALS[0], [materialId]);

    const activeItem: Tasbih3DItem = useMemo(() => {
        if (sunnahMode) return SUNNAH_STAGES[Math.min(sunnahIndex, SUNNAH_STAGES.length - 1)];
        return items.find(i => i.id === activeId) ?? items[0];
    }, [sunnahMode, sunnahIndex, items, activeId]);

    const currentCount = sunnahMode ? sunnahStepCount : (counts[activeItem.id] || 0);

    const displayCycleCount = useMemo(() => {
        if (sunnahMode) return sunnahStepCount;
        const t = activeItem.target;
        if (!t || currentCount === 0) return currentCount;
        const mod = currentCount % t;
        return mod === 0 ? t : mod;
    }, [sunnahMode, sunnahStepCount, activeItem.target, currentCount]);

    const completedDiamonds = useMemo(() => {
        if (sunnahMode) return sunnahFinished ? 3 : Math.min(3, sunnahIndex);
        const t = activeItem.target;
        return t > 0 ? Math.min(3, Math.floor(currentCount / t)) : Math.min(3, Math.floor(currentCount / 33));
    }, [sunnahMode, sunnahFinished, sunnahIndex, activeItem.target, currentCount]);

    const totalAll = useMemo(() => {
        if (sunnahMode) {
            const prior = SUNNAH_STAGES.slice(0, sunnahIndex).reduce((acc, s) => acc + s.target, 0);
            return prior + sunnahStepCount;
        }
        return Object.values(counts).reduce((a, b) => a + b, 0);
    }, [sunnahMode, sunnahIndex, sunnahStepCount, counts]);

    // 3D Bead animation state (top-to-bottom natural pull!)
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const strandState = useRef({
        offset: 0,           // smooth bead shift downward (0..1+)
        velocity: 0,
        dragOffset: 0,       // live finger drag downward in bead units
        sway: 0,
        swayVel: 0,
        beadIndex: 0,
        tiltX: 0,
        tiltY: 0,
    });
    const dragRef = useRef<{ x: number; y: number; active: boolean; consumed: boolean; id: number } | null>(null);
    const textSwipeRef = useRef<{ x: number; y: number } | null>(null);

    const triggerHalo = useCallback(() => {
        setHaloOpacity(1);
        window.setTimeout(() => setHaloOpacity(0), 1100);
    }, []);

    const advanceBead = useCallback(() => {
        const st = strandState.current;
        st.beadIndex += 1;
        st.offset -= 1; // jumps seamlessly back and springs smoothly to 0 (bead slides DOWN!)
        st.velocity = 10.5;
        st.swayVel += (Math.random() - 0.5) * 0.45;

        setCountBump(true);
        window.setTimeout(() => setCountBump(false), 140);

        let milestone = false;
        if (sunnahMode) {
            if (sunnahFinished) {
                setSunnahIndex(0);
                setSunnahStepCount(0);
                setSunnahFinished(false);
                return;
            }
            const stage = SUNNAH_STAGES[sunnahIndex];
            const nextVal = sunnahStepCount + 1;
            if (items.some(i => i.id === stage.id)) {
                onTapId(stage.id);
            }
            if (nextVal >= stage.target) {
                milestone = true;
                triggerHalo();
                if (sunnahIndex + 1 < SUNNAH_STAGES.length) {
                    setSunnahStepCount(stage.target);
                    window.setTimeout(() => {
                        setSunnahIndex(i => Math.min(SUNNAH_STAGES.length - 1, i + 1));
                        setSunnahStepCount(0);
                    }, 340);
                } else {
                    setSunnahStepCount(stage.target);
                    setSunnahFinished(true);
                }
            } else {
                milestone = nextVal === 11 || nextVal === 22;
                setSunnahStepCount(nextVal);
            }
        } else {
            const nextVal = currentCount + 1;
            onTapId(activeItem.id);
            const t = activeItem.target;
            if (t > 0 && nextVal % t === 0) {
                milestone = true;
                triggerHalo();
            } else if (nextVal % 33 === 0 || (mosqueMode && (nextVal % 33 === 11 || nextVal % 33 === 22))) {
                milestone = true;
            }
        }

        if (soundOn) playBeadClick(material.sound, milestone);
        pulseVibe(milestone);
    }, [sunnahMode, sunnahFinished, sunnahIndex, sunnahStepCount, items, onTapId, currentCount, activeItem.id, activeItem.target, mosqueMode, soundOn, material.sound, triggerHalo]);

    const shiftDhikr = useCallback((delta: number) => {
        if (sunnahMode || items.length < 2) return;
        const idx = items.findIndex(i => i.id === activeItem.id);
        if (idx < 0) return;
        const nextIdx = (idx + delta + items.length) % items.length;
        onSelectId(items[nextIdx].id);
        pulseVibe(false);
    }, [sunnahMode, items, activeItem.id, onSelectId]);

    // Gyroscope subtle lighting & sway when available
    useEffect(() => {
        if (mosqueMode) return;
        const onOrient = (e: DeviceOrientationEvent) => {
            if (e.gamma != null) strandState.current.tiltX = Math.max(-1, Math.min(1, e.gamma / 35));
            if (e.beta != null) strandState.current.tiltY = Math.max(-1, Math.min(1, (e.beta - 45) / 35));
        };
        window.addEventListener('deviceorientation', onOrient);
        return () => window.removeEventListener('deviceorientation', onOrient);
    }, [mosqueMode]);

    // 60-120fps Canvas 3D PBR Bead Strand Renderer (Natural Top -> Bottom Curve!)
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        let raf = 0;
        let lastTime = performance.now();

        const resize = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
            const w = window.innerWidth;
            const h = window.innerHeight;
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resize();
        window.addEventListener('resize', resize);

        const render = (now: number) => {
            const dt = Math.min(0.05, (now - lastTime) / 1000);
            lastTime = now;

            const st = strandState.current;
            // Critically damped spring back to 0 for silky natural bead glide downward
            const stiffness = 140;
            const damping = 18;
            const acc = -stiffness * st.offset - damping * st.velocity;
            st.velocity += acc * dt;
            st.offset += st.velocity * dt;
            if (Math.abs(st.offset) < 0.001 && Math.abs(st.velocity) < 0.01) {
                st.offset = 0;
                st.velocity = 0;
            }

            // Gentle pendulum sway
            st.swayVel += (-26 * st.sway - 5.2 * st.swayVel + st.tiltX * 0.8) * dt;
            st.sway += st.swayVel * dt;

            const w = window.innerWidth;
            const h = window.innerHeight;
            ctx.clearRect(0, 0, w, h);

            const isWide = w >= 600;
            const strandX = w * (isWide ? 0.72 : 0.76);
            const beadRadius = Math.min(44, Math.max(30, w * (isWide ? 0.055 : 0.088)));
            const spacing = beadRadius * 2.18;
            const centerY = h * 0.50;
            const totalShift = (st.offset + st.dragOffset) * spacing;

            // Compute curved 3D path (gentle natural S-curve from top to bottom)
            const xAtY = (y: number) => {
                const norm = (y - centerY) / (h * 0.52);
                const curve = Math.sin(norm * 1.15) * (isWide ? 24 : 16);
                return strandX + curve + st.sway * 14 * (1 - Math.min(1, Math.abs(norm) * 0.5));
            };

            // 1. Braided Cord behind beads
            ctx.save();
            ctx.beginPath();
            for (let y = -40; y <= h + 40; y += 16) {
                const x = xAtY(y);
                if (y === -40) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = material.cordColor;
            ctx.lineWidth = Math.max(2.4, beadRadius * 0.085);
            ctx.lineCap = 'round';
            ctx.stroke();

            // Subtle braid highlight along cord
            ctx.strokeStyle = 'rgba(255,255,255,0.16)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 5]);
            ctx.lineDashOffset = -(totalShift + st.beadIndex * spacing) * 0.6;
            ctx.stroke();
            ctx.restore();

            // 2. Render beads from top to bottom (-6 .. +6 around center)
            const visibleHalf = Math.ceil(h / spacing / 2) + 2;
            const lightOffX = -0.34 + st.tiltX * 0.14;
            const lightOffY = -0.36 + st.tiltY * 0.12;

            for (let i = -visibleHalf; i <= visibleHalf; i++) {
                // Gap right below the pulled center bead (natural Tasbih pause gap!)
                const pullGap = i > 0 ? beadRadius * 1.15 : 0;
                const y = centerY + i * spacing + totalShift + pullGap;
                if (y < -beadRadius * 2 || y > h + beadRadius * 2) continue;

                const x = xAtY(y);
                const logicalIdx = ((st.beadIndex - i) % 33 + 33) % 33;
                const isFasila = logicalIdx === 0;
                const depthScale = 1 - Math.min(0.14, Math.abs((y - centerY) / (h * 0.85)) * 0.14);
                const r = beadRadius * depthScale * (isFasila && material.silverFasila ? 0.82 : 1.0);

                // Soft contact shadow onto the bead below
                ctx.save();
                ctx.beginPath();
                ctx.ellipse(x + 6, y + r * 0.86, r * 0.72, r * 0.24, 0, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
                ctx.fill();
                ctx.restore();

                // Main 3D PBR Sphere
                ctx.save();
                ctx.beginPath();
                ctx.arc(x, y, r, 0, Math.PI * 2);
                ctx.clip();

                const gx = x + r * lightOffX;
                const gy = y + r * lightOffY;
                const grad = ctx.createRadialGradient(gx, gy, r * 0.08, x, y, r * 1.08);
                if (isFasila && material.silverFasila) {
                    grad.addColorStop(0, '#ffffff');
                    grad.addColorStop(0.35, '#cfd8dc');
                    grad.addColorStop(0.78, '#607078');
                    grad.addColorStop(1, '#1c2428');
                } else {
                    grad.addColorStop(0, material.core[0]);
                    grad.addColorStop(0.55, material.core[1]);
                    grad.addColorStop(1, material.core[2]);
                }
                ctx.fillStyle = grad;
                ctx.fillRect(x - r, y - r, r * 2, r * 2);

                // Translucent inner cord glow (Ambre royal & Jade)
                if (material.translucent) {
                    const cordGrad = ctx.createLinearGradient(x - r * 0.28, y, x + r * 0.28, y);
                    cordGrad.addColorStop(0, 'rgba(0,0,0,0)');
                    cordGrad.addColorStop(0.5, material.id === 'amber' ? 'rgba(185, 28, 22, 0.55)' : 'rgba(15, 75, 42, 0.35)');
                    cordGrad.addColorStop(1, 'rgba(0,0,0,0)');
                    ctx.fillStyle = cordGrad;
                    ctx.fillRect(x - r * 0.3, y - r, r * 0.6, r * 2);
                }

                // Warm organic wood grain veins (Bois d'olivier)
                if (material.veins) {
                    ctx.strokeStyle = 'rgba(42, 20, 6, 0.24)';
                    ctx.lineWidth = 1.4;
                    const seed = (logicalIdx * 17) % 11;
                    for (let v = -2; v <= 2; v++) {
                        ctx.beginPath();
                        ctx.ellipse(x + (seed - 5) * 1.4, y + v * r * 0.34, r * 1.08, r * 0.28, 0.22, 0, Math.PI * 2);
                        ctx.stroke();
                    }
                }

                // Silver Fasila beaded equator ring on Turquoise
                if (isFasila && material.silverFasila) {
                    for (let p = -4; p <= 4; p++) {
                        ctx.beginPath();
                        ctx.arc(x + p * (r * 0.22), y, r * 0.11, 0, Math.PI * 2);
                        ctx.fillStyle = 'rgba(255,255,255,0.85)';
                        ctx.fill();
                    }
                }

                // Gold equator ring on Onyx & Or every 11th bead
                if (material.goldRim && logicalIdx % 11 === 0) {
                    ctx.strokeStyle = 'rgba(216, 180, 90, 0.68)';
                    ctx.lineWidth = 2.2;
                    ctx.beginPath();
                    ctx.ellipse(x, y, r * 0.96, r * 0.22, 0.08, 0, Math.PI * 2);
                    ctx.stroke();
                }

                // Studio Rim Light (back-right warm edge)
                const rim = ctx.createRadialGradient(x + r * 0.55, y + r * 0.52, r * 0.15, x + r * 0.45, y + r * 0.45, r * 0.85);
                rim.addColorStop(0, material.spec);
                rim.addColorStop(1, 'rgba(255,255,255,0)');
                ctx.globalAlpha = 0.22;
                ctx.fillStyle = rim;
                ctx.fillRect(x - r, y - r, r * 2, r * 2);
                ctx.globalAlpha = 1;

                // Crisp specular studio reflection dot
                ctx.beginPath();
                ctx.ellipse(x + r * (lightOffX * 1.15), y + r * (lightOffY * 1.15), r * 0.24, r * 0.13, -0.55, 0, Math.PI * 2);
                ctx.fillStyle = material.spec;
                ctx.fill();

                ctx.restore();
            }

            raf = requestAnimationFrame(render);
        };

        raf = requestAnimationFrame(render);
        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener('resize', resize);
        };
    }, [material]);

    // Top-to-bottom drag + tap interaction on the 3D bead canvas
    const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (mosqueMode) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { x: e.clientX, y: e.clientY, active: true, consumed: false, id: e.pointerId };
    };

    const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const d = dragRef.current;
        if (!d || !d.active || d.id !== e.pointerId) return;
        const dy = e.clientY - d.y;
        // Pull downward (top-to-bottom) moves the bead smoothly along the cord!
        const norm = Math.max(-0.18, Math.min(1.05, dy / 72));
        strandState.current.dragOffset = norm;
        if (dy > 42 && !d.consumed) {
            d.consumed = true;
            strandState.current.dragOffset = 0;
            advanceBead();
        }
    };

    const onCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const d = dragRef.current;
        if (!d || d.id !== e.pointerId) return;
        const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
        dragRef.current = null;
        strandState.current.dragOffset = 0;
        if (!d.consumed && moved < 22) {
            advanceBead();
        }
    };

    return (
        <div className="tasbih3d-overlay" role="dialog" aria-modal="true" aria-label="Tasbih 3D">
            {/* Cycle-completion luminous aura */}
            <div
                className="tasbih3d-halo"
                style={{
                    opacity: haloOpacity,
                    background: `radial-gradient(circle at 72% 50%, ${material.accent}66 0%, ${material.accent}22 36%, transparent 72%)`,
                }}
            />

            {/* 60-120fps Interactive 3D Bead Strand */}
            <canvas
                ref={canvasRef}
                className="tasbih3d-canvas"
                style={{ opacity: mosqueMode ? 0.14 : 1 }}
                onPointerDown={onCanvasPointerDown}
                onPointerMove={onCanvasPointerMove}
                onPointerUp={onCanvasPointerUp}
                onPointerCancel={() => {
                    dragRef.current = null;
                    strandState.current.dragOffset = 0;
                }}
            />

            <div className="tasbih3d-vignette-top" />
            <div className="tasbih3d-vignette-bottom" />

            {/* Left Luxury Typography Column */}
            <div className="tasbih3d-content" style={{ opacity: mosqueMode ? 0.16 : 1 }}>
                <div
                    className="tasbih3d-text-col"
                    style={{ color: material.textTint }}
                    onPointerDown={e => {
                        textSwipeRef.current = { x: e.clientX, y: e.clientY };
                    }}
                    onPointerUp={e => {
                        const start = textSwipeRef.current;
                        textSwipeRef.current = null;
                        if (!start || sunnahMode || mosqueMode) return;
                        const dx = e.clientX - start.x;
                        const dy = e.clientY - start.y;
                        if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                            shiftDhikr(dx < 0 ? 1 : -1);
                        }
                    }}
                >
                    {sunnahMode && (
                        <span
                            className="tasbih3d-sunnah-badge"
                            style={{ color: material.accent, background: `${material.accent}24` }}
                        >
                            <MoonStar size={11} />
                            {sunnahFinished ? 'Taqabbal Allâh · 100/100' : `Après prière · ${sunnahIndex + 1}/4`}
                        </span>
                    )}

                    <p
                        className={`tasbih3d-arabic${activeItem.text.length > 42 ? ' is-long' : ''}`}
                        dir="rtl"
                        lang="ar"
                    >
                        {formatDivineNames(activeItem.text)}
                    </p>

                    <button
                        type="button"
                        className={`tasbih3d-phonetic-btn${activeItem.textFr.length > 28 ? ' is-long' : ''}`}
                        style={{ color: `${material.textTint}cc` }}
                        onClick={() => {
                            if (!sunnahMode) setShowDhikrPicker(true);
                        }}
                    >
                        <span>{activeItem.textFr}</span>
                        {!sunnahMode && <ChevronDown size={13} style={{ flexShrink: 0 }} />}
                    </button>

                    {activeItem.descFr && (
                        <p className="tasbih3d-meaning">« {activeItem.descFr} »</p>
                    )}

                    <div className={`tasbih3d-count${countBump ? ' is-bump' : ''}`}>
                        {displayCycleCount}
                    </div>

                    <div className="tasbih3d-target">
                        {activeItem.target > 0 ? `SUR ${activeItem.target}` : 'LIBRE'}
                    </div>

                    <div className="tasbih3d-diamonds" aria-hidden="true">
                        {[0, 1, 2].map(idx => {
                            const filled = idx < completedDiamonds;
                            return (
                                <span
                                    key={idx}
                                    className={`tasbih3d-diamond${filled ? ' is-filled' : ''}`}
                                    style={
                                        filled
                                            ? { background: material.accent, borderColor: material.accent }
                                            : undefined
                                    }
                                />
                            );
                        })}
                    </div>

                    {totalAll > 0 && (
                        <div className="tasbih3d-total">
                            {sunnahMode ? `${totalAll} / 100` : `${totalAll} AU TOTAL`}
                        </div>
                    )}

                    {sunnahMode && sunnahFinished && (
                        <button
                            type="button"
                            className="tasbih3d-restart-btn"
                            style={{ background: material.accent }}
                            onClick={() => {
                                setSunnahIndex(0);
                                setSunnahStepCount(0);
                                setSunnahFinished(false);
                            }}
                        >
                            <RotateCcw size={13} />
                            Recommencer (99+1)
                        </button>
                    )}
                </div>
            </div>

            {/* Full-screen invisible tap/pull canvas in Mosque / Eyes-closed mode */}
            {mosqueMode && (
                <div
                    className="tasbih3d-mosque-layer"
                    onClick={advanceBead}
                    aria-label="Toucher n'importe où pour compter"
                />
            )}

            {/* Top Studio Controls */}
            <div className="tasbih3d-topbar">
                <div className="tasbih3d-topbar-left">
                    <button
                        type="button"
                        className="tasbih3d-icon-btn"
                        onClick={onClose}
                        aria-label="Fermer le Tasbih"
                    >
                        <ChevronLeft size={18} />
                    </button>

                    {!mosqueMode && (
                        <button
                            type="button"
                            className={`tasbih3d-pill-btn${sunnahMode ? ' is-active' : ''}`}
                            style={sunnahMode ? { background: material.accent } : undefined}
                            onClick={() => {
                                if (sunnahMode) {
                                    setSunnahMode(false);
                                } else {
                                    setSunnahMode(true);
                                    setSunnahIndex(0);
                                    setSunnahStepCount(0);
                                    setSunnahFinished(false);
                                }
                            }}
                        >
                            <MoonStar size={12} />
                            <span>Après prière</span>
                        </button>
                    )}
                </div>

                <div className="tasbih3d-topbar-right">
                    <button
                        type="button"
                        className={mosqueMode ? 'tasbih3d-pill-btn' : 'tasbih3d-icon-btn'}
                        style={mosqueMode ? { color: material.accent, borderColor: `${material.accent}44` } : undefined}
                        onClick={() => setMosqueMode(v => !v)}
                        aria-label="Mode Yeux fermés / Mosquée"
                    >
                        {mosqueMode ? <EyeOff size={14} /> : <Eye size={16} />}
                        {mosqueMode && <span>Mosquée</span>}
                    </button>

                    {!mosqueMode && (
                        <>
                            {canUndo && !sunnahMode && (
                                <button
                                    type="button"
                                    className="tasbih3d-icon-btn"
                                    onClick={onUndo}
                                    aria-label="Annuler le dernier compte"
                                >
                                    <Undo2 size={15} />
                                </button>
                            )}
                            <button
                                type="button"
                                className="tasbih3d-icon-btn"
                                style={soundOn ? { color: material.accent } : undefined}
                                onClick={() => {
                                    setSoundOn(v => {
                                        const next = !v;
                                        localStorage.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
                                        return next;
                                    });
                                }}
                                aria-label={soundOn ? 'Couper le son des perles' : 'Activer le son des perles'}
                            >
                                {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
                            </button>
                            <button
                                type="button"
                                className="tasbih3d-icon-btn"
                                onClick={() => {
                                    if (sunnahMode) {
                                        setSunnahIndex(0);
                                        setSunnahStepCount(0);
                                        setSunnahFinished(false);
                                    } else {
                                        onResetId(activeItem.id);
                                    }
                                }}
                                aria-label="Remettre ce compteur à zéro"
                            >
                                <RotateCcw size={15} />
                            </button>
                        </>
                    )}
                </div>
            </div>

            {mosqueMode ? (
                <div className="tasbih3d-mosque-hint">
                    Mode Mosquée · Touche n&apos;importe où · Vibrations 11 / 22 / 33
                </div>
            ) : (
                <div className="tasbih3d-bottombar">
                    <button
                        type="button"
                        className="tasbih3d-material-pill"
                        style={{ borderColor: `${material.accent}48` }}
                        onClick={() => setShowMaterials(true)}
                    >
                        <span className="tasbih3d-swatches" aria-hidden="true">
                            {MATERIALS.slice(0, 4).map(m => (
                                <span key={m.id} className="tasbih3d-swatch" style={{ background: m.accent }} />
                            ))}
                        </span>
                        <span>{material.title}</span>
                    </button>
                    <span className="tasbih3d-pull-hint">Tire vers le bas ↓</span>
                </div>
            )}

            {/* 6-Material Studio Selector */}
            {showMaterials && (
                <div className="tasbih3d-sheet-backdrop" onClick={() => setShowMaterials(false)}>
                    <div className="tasbih3d-sheet" onClick={e => e.stopPropagation()}>
                        <div className="tasbih3d-sheet-head">
                            <h3>Matière des perles (6 finitions)</h3>
                            <button type="button" className="tasbih3d-icon-btn" onClick={() => setShowMaterials(false)}>
                                <X size={16} />
                            </button>
                        </div>
                        <div className="tasbih3d-mat-grid">
                            {MATERIALS.map(m => {
                                const sel = m.id === material.id;
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        className={`tasbih3d-mat-card${sel ? ' is-selected' : ''}`}
                                        style={sel ? { borderColor: m.accent } : undefined}
                                        onClick={() => {
                                            setMaterialId(m.id);
                                            localStorage.setItem(MAT_STORAGE_KEY, m.id);
                                            if (soundOn) playBeadClick(m.sound, false);
                                            setShowMaterials(false);
                                        }}
                                    >
                                        <span
                                            className="tasbih3d-mat-orb"
                                            style={{
                                                background: `radial-gradient(circle at 32% 30%, ${m.core[0]}, ${m.core[1]} 58%, ${m.core[2]})`,
                                            }}
                                        />
                                        <span className="tasbih3d-mat-meta">
                                            <strong>{m.title}</strong>
                                            <small>{m.subtitle}</small>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}

            {/* Dhikr Picker Sheet */}
            {showDhikrPicker && (
                <div className="tasbih3d-sheet-backdrop" onClick={() => setShowDhikrPicker(false)}>
                    <div className="tasbih3d-sheet" onClick={e => e.stopPropagation()}>
                        <div className="tasbih3d-sheet-head">
                            <h3>Choisir un Dhikr</h3>
                            <button type="button" className="tasbih3d-icon-btn" onClick={() => setShowDhikrPicker(false)}>
                                <X size={16} />
                            </button>
                        </div>
                        <div className="tasbih3d-dhikr-list">
                            {items.map(it => {
                                const sel = it.id === activeItem.id;
                                const c = counts[it.id] || 0;
                                return (
                                    <button
                                        key={it.id}
                                        type="button"
                                        className={`tasbih3d-dhikr-row${sel ? ' is-selected' : ''}`}
                                        onClick={() => {
                                            onSelectId(it.id);
                                            setShowDhikrPicker(false);
                                        }}
                                    >
                                        <div>
                                            <span className="tasbih3d-dhikr-row-ar" dir="rtl" lang="ar">
                                                {formatDivineNames(it.text)}
                                            </span>
                                            <span className="tasbih3d-dhikr-row-fr">{it.textFr}</span>
                                            {it.descFr && <span className="tasbih3d-dhikr-row-desc">{it.descFr}</span>}
                                        </div>
                                        <span className="tasbih3d-dhikr-row-count">
                                            {it.target > 0 ? `${c}/${it.target}` : `${c}`}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
