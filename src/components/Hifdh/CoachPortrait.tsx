import { useEffect, useRef, type RefObject } from 'react';
import { mouthAt, type CoachSpeech, type MouthPose } from './coachSpeech';
import rig from './coachPortraitRig.json';

const { width, height, outer, poses } = rig;
const names = Object.keys(poses) as MouthPose[];
const mouthXs = outer.map(([x]) => x);
const mouthYs = outer.map(([,y]) => y);
const mouthLeft = Math.min(...mouthXs), mouthRight = Math.max(...mouthXs);
const mouthTop = Math.min(...mouthYs), mouthBottom = Math.max(...mouthYs);
const border = [
    [width, height / 2], [width, height], [width / 2, height], [0, height],
    [0, height / 2], [0, 0], [width / 2, 0], [width, 0],
];
const indices = new Uint16Array(8 * 15);
for (let i = 0; i < 8; i++) {
    const next = (i + 1) % 8;
    indices.set([
        17 + i, 17 + next, i, 17 + next, next, i,
        i, next, 8 + i, next, 8 + next, 8 + i, 8 + i, 8 + next, 16,
    ], i * 15);
}

type Painter = {
    draw: (from: MouthPose, to: MouthPose, blend: number) => void;
    dispose: () => void;
    renderer: string;
};
let atlasLoad: Promise<HTMLImageElement> | undefined;
function loadAtlas() {
    atlasLoad ??= new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = '/coach-motion/phoneme-poses.jpg';
    }).catch(error => { atlasLoad = undefined; throw error; });
    return atlasLoad;
}

function createPainter(canvas: HTMLCanvasElement, atlas: HTMLImageElement): Painter | undefined {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
    if (!gl) {
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        return {
            renderer: 'canvas',
            draw(from, to, blend) {
                ctx.globalAlpha = 1;
                ctx.drawImage(atlas, poses[from].cell * width, 0, width, height, 0, 0, width, height);
                if (blend) {
                    ctx.globalAlpha = blend;
                    ctx.drawImage(atlas, poses[to].cell * width, 0, width, height, 0, 0, width, height);
                }
            },
            dispose() {},
        };
    }

    const vertex = gl.createShader(gl.VERTEX_SHADER);
    const fragment = gl.createShader(gl.FRAGMENT_SHADER);
    const program = gl.createProgram();
    const texture = gl.createTexture();
    const triangles = gl.createBuffer();
    if (!vertex || !fragment || !program || !texture || !triangles) return;
    gl.shaderSource(vertex, `
        attribute vec2 fromPoint;
        attribute vec2 toPoint;
        uniform highp vec2 size;
        uniform vec2 cells;
        uniform highp float atlasWidth;
        uniform highp float blend;
        varying highp vec2 fromUV;
        varying highp vec2 toUV;
        varying highp vec2 pixel;
        void main() {
            pixel = mix(fromPoint, toPoint, blend);
            vec2 point = pixel / size;
            gl_Position = vec4(point.x * 2.0 - 1.0, 1.0 - point.y * 2.0, 0.0, 1.0);
            fromUV = vec2((fromPoint.x + cells.x) / atlasWidth, fromPoint.y / size.y);
            toUV = vec2((toPoint.x + cells.y) / atlasWidth, toPoint.y / size.y);
        }
    `);
    gl.shaderSource(fragment, `
        precision mediump float;
        uniform sampler2D atlas;
        uniform highp float blend;
        uniform highp float atlasWidth;
        uniform highp vec2 size;
        uniform highp vec4 mouthWindow;
        varying highp vec2 fromUV;
        varying highp vec2 toUV;
        varying highp vec2 pixel;
        void main() {
            vec4 base = texture2D(atlas, pixel / vec2(atlasWidth, size.y));
            vec4 mouth = mix(texture2D(atlas, fromUV), texture2D(atlas, toUV), blend);
            float distanceToMouth = length((pixel - mouthWindow.xy) / mouthWindow.zw);
            gl_FragColor = mix(base, mouth, 1.0 - smoothstep(0.65, 1.0, distanceToMouth));
        }
    `);
    gl.compileShader(vertex);
    gl.compileShader(fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        gl.deleteTexture(texture);
        gl.deleteBuffer(triangles);
        return;
    }
    const buffers = new Map<MouthPose, WebGLBuffer | null>();
    for (const name of names) {
        const buffer = gl.createBuffer();
        buffers.set(name, buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...outer, ...poses[name].points, ...border].flat()), gl.STATIC_DRAW);
    }
    gl.useProgram(program);
    gl.viewport(0, 0, width, height);
    gl.uniform2f(gl.getUniformLocation(program, 'size'), width, height);
    gl.uniform1f(gl.getUniformLocation(program, 'atlasWidth'), atlas.naturalWidth);
    gl.uniform4f(gl.getUniformLocation(program, 'mouthWindow'),
        (mouthLeft + mouthRight) / 2, (mouthTop + mouthBottom) / 2,
        (mouthRight - mouthLeft) / 2, (mouthBottom - mouthTop) / 2);
    const blendLocation = gl.getUniformLocation(program, 'blend');
    const cellsLocation = gl.getUniformLocation(program, 'cells');
    const fromLocation = gl.getAttribLocation(program, 'fromPoint');
    const toLocation = gl.getAttribLocation(program, 'toPoint');
    gl.enableVertexAttribArray(fromLocation);
    gl.enableVertexAttribArray(toLocation);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    let previousFrom: MouthPose | undefined;
    let previousTo: MouthPose | undefined;
    const bind = (location: number, pose: MouthPose) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.get(pose) ?? null);
        gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    };
    return {
        renderer: 'webgl',
        draw(from, to, blend) {
            if (from !== previousFrom || to !== previousTo) {
                bind(fromLocation, from);
                bind(toLocation, to);
                gl.uniform2f(cellsLocation, poses[from].cell * width, poses[to].cell * width);
                previousFrom = from;
                previousTo = to;
            }
            gl.uniform1f(blendLocation, blend);
            gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
        },
        dispose() {
            for (const buffer of buffers.values()) gl.deleteBuffer(buffer);
            gl.deleteBuffer(triangles);
            gl.deleteTexture(texture);
            gl.deleteProgram(program);
        },
    };
}

export function CoachPortrait({ audio, speech }: { audio: RefObject<HTMLAudioElement | null>; speech?: CoachSpeech }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const speaking = useRef(speech);
    speaking.current = speech;
    useEffect(() => {
        const element = audio.current;
        const face = canvas.current;
        if (!element || !face || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        let painter: Painter | undefined;
        let disposed = false;
        let frame = 0;
        function stop() {
            cancelAnimationFrame(frame);
            frame = 0;
        }
        let previous: ReturnType<typeof mouthAt> | undefined;
        let previousMediaTime = -1;
        const draw = () => {
            if (element.paused || element.ended || !painter) { stop(); return; }
            const phrase = speaking.current;
            const time = element.currentTime;
            if (phrase && time !== previousMediaTime) {
                const state = mouthAt(phrase, time * 1000, element.duration * 1000);
                if (!previous || previous.left !== state.left || previous.right !== state.right || Math.abs(previous.blend - state.blend) > .003) {
                    painter.draw(state.left, state.right, state.blend);
                    previous = state;
                    face.dataset.pose = state.blend < .5 ? state.left : state.right;
                }
                previousMediaTime = time;
            }
            frame = requestAnimationFrame(draw);
        };
        const start = () => {
            previousMediaTime = -1;
            if (painter && !frame) frame = requestAnimationFrame(draw);
        };
        void loadAtlas().then(atlas => {
            if (disposed) return;
            painter = createPainter(face, atlas);
            if (!painter) return;
            painter.draw('rest', 'rest', 0);
            face.dataset.renderer = painter.renderer;
            face.dataset.visible = 'true';
            if (!element.paused && element.readyState >= 3) start();
        }).catch(() => undefined);
        element.addEventListener('playing', start);
        element.addEventListener('pause', stop);
        element.addEventListener('waiting', stop);
        element.addEventListener('ended', stop);
        return () => {
            disposed = true;
            stop();
            painter?.dispose();
            element.removeEventListener('playing', start);
            element.removeEventListener('pause', stop);
            element.removeEventListener('waiting', stop);
            element.removeEventListener('ended', stop);
        };
    }, [audio]);
    return <div aria-hidden="true" className="memory-coach-face" style={{ backgroundImage: 'url(/images/memory-coach-portrait.jpg)' }}>
        <canvas ref={canvas} width={width} height={height} data-motion-source={speech?.source} />
    </div>;
}
