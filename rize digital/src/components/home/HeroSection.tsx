import { useState, useEffect, useRef, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import gsap from 'gsap';

import * as THREE from 'three';
import { HeroArrowRight } from './HeroIcons';
import {
  LEFT_TOPIC_CARDS,
  RIGHT_TOPIC_CARDS,
  createTopicCardTexture,
  type HeroTopicCard,
} from './heroTopicCards';

interface DisposableResource {
  dispose: () => void;
}

interface TextureLike extends DisposableResource {
  anisotropy: number;
  colorSpace: string;
  wrapS: number;
  wrapT: number;
  generateMipmaps: boolean;
  image?: { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number };
}

interface RendererLike extends DisposableResource {
  domElement: HTMLCanvasElement;
  capabilities?: { getMaxAnisotropy?: () => number };
  setPixelRatio: (ratio: number) => void;
  setSize: (w: number, h: number) => void;
  render: (scene: unknown, camera: unknown) => void;
}

interface SlabMesh {
  name: string;
  position: { x: number; y: number; z: number; copy: (v: unknown) => void };
  rotation: { copy: (e: unknown) => void };
  scale: { set: (x: number, y: number, z: number) => void };
  geometry: DisposableResource;
  material: {
    map: TextureLike | null;
    opacity: number;
    needsUpdate: boolean;
    dispose: () => void;
  };
  userData: { topic?: HeroTopicCard };
}

interface TunnelSegmentGroup {
  position: { z: number };
  children: Array<{
    name?: string;
    geometry?: DisposableResource;
    material?: { dispose: () => void };
  }>;
  add: (obj: unknown) => void;
  remove: (obj: unknown) => void;
  traverse: (cb: (obj: unknown) => void) => void;
}

// Custom CountUp Hook (preserved from original HeroSection)
function useCountUp(end: number, duration: number = 900, delay: number = 50) {
  const [count, setCount] = useState(end);

  useEffect(() => {
    let startTimestamp: number | null = null;
    let timerId = 0;

    const step = (timestamp: number) => {
      if (!startTimestamp) startTimestamp = timestamp;
      const progress = Math.min((timestamp - startTimestamp) / duration, 1);
      const easeProgress = 1 - Math.pow(1 - progress, 3);
      setCount(Math.floor(easeProgress * end));

      if (progress < 1) {
        timerId = window.requestAnimationFrame(step);
      }
    };

    const startTimer = setTimeout(() => {
      timerId = window.requestAnimationFrame(step);
    }, delay);

    return () => {
      clearTimeout(startTimer);
      cancelAnimationFrame(timerId);
    };
  }, [end, duration, delay]);

  return count;
}

// Existing Hero Heading Content aligned in 3 centered lines
function TypewriterHeading() {
  return (
    <h1 className="font-sans text-center text-[1.15rem] sm:text-2xl md:text-[1.75rem] lg:text-[1.95rem] font-black leading-[1.18] tracking-tight mb-5 select-none">
      <span className="block text-white">Digital Marketing</span>
      <span className="block text-white">Agency in India for</span>
      <span className="block text-[#7C3AED] font-black">
        SEO, Growth &amp; Online Success
        <span
          className="inline-block w-[3px] h-[18px] sm:h-[24px] lg:h-[28px] bg-[#7C3AED] ml-1.5 align-middle animate-pulse"
          aria-hidden="true"
        />
      </span>
    </h1>
  );
}

// Framer Infinite-Scroll 3D Grid Tunnel populated with our 14 Topic Cards
function HeroTunnelCanvas({ trackRef }: { trackRef: RefObject<HTMLElement | null> }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const TUNNEL_WIDTH = 20;
    const TUNNEL_HEIGHT = 16;
    const SEGMENT_DEPTH = 7.6;
    const NUM_SEGMENTS = 14;
    const FLOOR_COLS = 4;
    const WALL_ROWS = 2;
    const COL_WIDTH = TUNNEL_WIDTH / FLOOR_COLS;
    const ROW_HEIGHT = TUNNEL_HEIGHT / WALL_ROWS;
    const TOTAL_SCROLL_Z = 118; // ~15.5 segments traveled across the sticky hero scroll

    const ALL_TOPIC_CARDS: HeroTopicCard[] = [...LEFT_TOPIC_CARDS, ...RIGHT_TOPIC_CARDS];

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const getFov = (w: number) => (w < 768 ? 80 : 70);

    let isDisposed = false;
    let frameId = 0;
    let isVisible = true;
    let scrollProgress = 0;
    let autoGlideZ = 0;
    let lastTime = performance.now();
    let topicCursor = 0;

    const updateScrollProgress = () => {
      const trackEl = trackRef.current;
      if (!trackEl) {
        scrollProgress = 0;
        return;
      }
      const rect = trackEl.getBoundingClientRect();
      const maxScroll = Math.max(1, trackEl.offsetHeight - window.innerHeight);
      scrollProgress = Math.max(0, Math.min(1, -rect.top / maxScroll));
    };
    updateScrollProgress();

    const scene = new THREE.Scene();
    const bgColor = 0x050505;
    scene.background = new THREE.Color(bgColor);
    // Linear fog keeps foreground and mid-tunnel cards vivid and sharp, fading smoothly deep in the tunnel
    scene.fog = new THREE.Fog(bgColor, 28, 76);

    const camera = new THREE.PerspectiveCamera(getFov(width), width / height, 0.1, 1000);
    camera.position.set(0, 0, 0);

    let renderer: RendererLike;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const maxAnisotropy = Math.min(16, renderer.capabilities?.getMaxAnisotropy?.() || 8);

    // Pre-generate all 14 Topic Card textures once with crisp anisotropic filtering
    const texturePool = ALL_TOPIC_CARDS.map((topic) => {
      const texture = createTopicCardTexture(topic, maxAnisotropy);
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      return {
        topic,
        texture: texture as unknown as TextureLike,
      };
    });

    const pickNextTopicEntry = () => {
      const entry = texturePool[topicCursor % texturePool.length];
      topicCursor += 1;
      return entry;
    };

    const slabMeshes: SlabMesh[] = [];
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const clearSegmentSlabs = (segment: TunnelSegmentGroup) => {
      const toRemove: SlabMesh[] = [];
      segment.traverse((child) => {
        const maybeMesh = child as SlabMesh;
        if (maybeMesh.name === 'slab_image') {
          toRemove.push(maybeMesh);
        }
      });
      toRemove.forEach((mesh) => {
        segment.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        const idx = slabMeshes.indexOf(mesh);
        if (idx !== -1) slabMeshes.splice(idx, 1);
      });
    };

    const populateTopicCards = (
      group: TunnelSegmentGroup,
      w: number,
      h: number,
      d: number
    ) => {
      const cellMargin = 0.24;

      const addCardSlab = (
        pos: THREE.Vector3,
        rot: THREE.Euler,
        cellW: number,
        cellH: number
      ) => {
        const { topic, texture } = pickNextTopicEntry();
        const imgW = texture.image?.naturalWidth || texture.image?.width || 840;
        const imgH = texture.image?.naturalHeight || texture.image?.height || 1020;
        const cardAspect = imgW / imgH;

        const maxW = cellW - cellMargin;
        const maxH = cellH - cellMargin;
        let fitW = maxW;
        let fitH = fitW / cardAspect;
        if (fitH > maxH) {
          fitH = maxH;
          fitW = fitH * cardAspect;
        }

        const geom = new THREE.PlaneGeometry(fitW, fitH);
        const mat = new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
        });

        const mesh = new THREE.Mesh(geom, mat) as unknown as SlabMesh;
        mesh.position.copy(pos);
        mesh.rotation.copy(rot);
        mesh.name = 'slab_image';
        mesh.userData = { topic };
        group.add(mesh);
        slabMeshes.push(mesh);

        gsap.to(mat, { opacity: 1, duration: 0.65, ease: 'power2.out' });
      };

      // Outer floor columns (leave center floor clear, frame left & right sides)
      [0, 3].forEach((colIdx) => {
        if (Math.random() > 0.65) {
          addCardSlab(
            new THREE.Vector3(-w + colIdx * COL_WIDTH + COL_WIDTH / 2, -h, -d / 2),
            new THREE.Euler(-Math.PI / 2, 0, 0),
            COL_WIDTH,
            d
          );
        }
      });

      // Ceiling slabs
      for (let i = 0; i < FLOOR_COLS; i++) {
        if (Math.random() > 0.72) {
          addCardSlab(
            new THREE.Vector3(-w + i * COL_WIDTH + COL_WIDTH / 2, h, -d / 2),
            new THREE.Euler(Math.PI / 2, 0, 0),
            COL_WIDTH,
            d
          );
          break;
        }
      }

      // Left wall card — fills ~93% of the grid box width and 100% of height
      const leftRow = Math.floor(Math.random() * WALL_ROWS);
      addCardSlab(
        new THREE.Vector3(-w, -h + leftRow * ROW_HEIGHT + ROW_HEIGHT / 2, -d / 2),
        new THREE.Euler(0, Math.PI / 2, 0),
        d,
        ROW_HEIGHT
      );

      // Right wall card — paired across on the alternate row
      const rightRow = (leftRow + 1) % WALL_ROWS;
      addCardSlab(
        new THREE.Vector3(w, -h + rightRow * ROW_HEIGHT + ROW_HEIGHT / 2, -d / 2),
        new THREE.Euler(0, -Math.PI / 2, 0),
        d,
        ROW_HEIGHT
      );
    };

    const createSegment = (zPos: number): TunnelSegmentGroup => {
      const group = new THREE.Group() as unknown as TunnelSegmentGroup;
      group.position.z = zPos;

      const w = TUNNEL_WIDTH / 2;
      const h = TUNNEL_HEIGHT / 2;
      const d = SEGMENT_DEPTH;

      const lineMaterial = new THREE.LineBasicMaterial({
        color: 0x555555,
        transparent: true,
        opacity: 0.35,
      });

      const lineGeo = new THREE.BufferGeometry();
      const vertices: number[] = [];

      for (let i = 0; i <= FLOOR_COLS; i++) {
        const x = -w + i * COL_WIDTH;
        vertices.push(x, -h, 0, x, -h, -d);
        vertices.push(x, h, 0, x, h, -d);
      }

      for (let i = 1; i < WALL_ROWS; i++) {
        const y = -h + i * ROW_HEIGHT;
        vertices.push(-w, y, 0, -w, y, -d);
        vertices.push(w, y, 0, w, y, -d);
      }

      vertices.push(-w, -h, 0, w, -h, 0);
      vertices.push(-w, h, 0, w, h, 0);
      vertices.push(-w, -h, 0, -w, h, 0);
      vertices.push(w, -h, 0, w, h, 0);

      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      const lines = new THREE.LineSegments(lineGeo, lineMaterial);
      group.add(lines);

      populateTopicCards(group, w, h, d);
      return group;
    };

    const segments: TunnelSegmentGroup[] = [];
    for (let i = 0; i < NUM_SEGMENTS; i++) {
      const segment = createSegment(-i * SEGMENT_DEPTH);
      scene.add(segment as unknown as THREE.Object3D);
      segments.push(segment);
    }

    const tunnelLength = NUM_SEGMENTS * SEGMENT_DEPTH;

    const animate = (now: number) => {
      if (!isVisible || isDisposed) return;
      frameId = window.requestAnimationFrame(animate);

      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      autoGlideZ += dt * 0.65;

      const targetZ = -autoGlideZ - scrollProgress * TOTAL_SCROLL_Z;
      const currentZ = camera.position.z;
      camera.position.z += (targetZ - currentZ) * 0.085;

      const camZ = camera.position.z;
      segments.forEach((segment) => {
        if (segment.position.z > camZ + SEGMENT_DEPTH) {
          let minZ = camZ;
          segments.forEach((s) => {
            minZ = Math.min(minZ, s.position.z);
          });
          segment.position.z = minZ - SEGMENT_DEPTH;
          clearSegmentSlabs(segment);
          populateTopicCards(segment, TUNNEL_WIDTH / 2, TUNNEL_HEIGHT / 2, SEGMENT_DEPTH);
        }

        if (segment.position.z < camZ - tunnelLength - SEGMENT_DEPTH) {
          let maxZ = -999999;
          segments.forEach((s) => {
            maxZ = Math.max(maxZ, s.position.z);
          });
          segment.position.z = maxZ + SEGMENT_DEPTH;
          clearSegmentSlabs(segment);
          populateTopicCards(segment, TUNNEL_WIDTH / 2, TUNNEL_HEIGHT / 2, SEGMENT_DEPTH);
        }
      });

      renderer.render(scene, camera);
    };

    const findHitTopic = (clientX: number, clientY: number): HeroTopicCard | null => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(slabMeshes as unknown as THREE.Object3D[], false);
      if (!hits.length) return null;
      const hitMesh = hits[0].object as unknown as SlabMesh;
      return hitMesh.userData?.topic || null;
    };

    const interactionTarget = container.parentElement || container;
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('a, button')) return;
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('a, button')) {
        container.style.cursor = 'default';
        return;
      }
      const hit = findHitTopic(e.clientX, e.clientY);
      container.style.cursor = hit ? 'pointer' : 'default';
    };

    const onPointerUp = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('a, button')) return;
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (moved < 6) {
        const hit = findHitTopic(e.clientX, e.clientY);
        if (hit) {
          navigate(hit.path);
        }
      }
    };

    const observer = new IntersectionObserver(
      ([entry]) => {
        isVisible = entry.isIntersecting;
        window.cancelAnimationFrame(frameId);
        if (isVisible) {
          lastTime = performance.now();
          frameId = window.requestAnimationFrame(animate);
        }
      },
      { threshold: 0 }
    );
    observer.observe(container);

    const onScroll = () => {
      updateScrollProgress();
    };

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.fov = getFov(w);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      updateScrollProgress();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    interactionTarget.addEventListener('pointerdown', onPointerDown);
    interactionTarget.addEventListener('pointermove', onPointerMove, { passive: true });
    interactionTarget.addEventListener('pointerup', onPointerUp);
    frameId = window.requestAnimationFrame(animate);

    return () => {
      isDisposed = true;
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', handleResize);
      interactionTarget.removeEventListener('pointerdown', onPointerDown);
      interactionTarget.removeEventListener('pointermove', onPointerMove);
      interactionTarget.removeEventListener('pointerup', onPointerUp);
      window.cancelAnimationFrame(frameId);

      segments.forEach((segment) => {
        clearSegmentSlabs(segment);
        segment.children.forEach((child) => {
          child.geometry?.dispose();
          child.material?.dispose();
        });
      });
      texturePool.forEach(({ texture }) => texture.dispose());
      renderer.dispose();
    };
  }, [navigate, trackRef]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 w-full h-full overflow-hidden bg-[#050505]"
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  );
}

export default function HeroSection() {
  const count = useCountUp(20);
  const trackRef = useRef<HTMLElement>(null);

  return (
    <section
      ref={trackRef}
      className="relative w-full h-[500vh] bg-[#050505]"
    >
      <div className="sticky top-0 w-full h-screen flex flex-col justify-center items-center overflow-hidden bg-[#050505] px-4 sm:px-6 lg:px-8 pt-16">
        <style>{`
        @property --border-angle {
          syntax: '<angle>';
          inherits: false;
          initial-value: 0deg;
        }

        @keyframes rotate-gradient {
          from {
            --border-angle: 0deg;
          }
          to {
            --border-angle: 360deg;
          }
        }

        .btn-border-wrap {
          position: relative;
          border-radius: 50px;
          padding: 2.5px;
          background: transparent;
          display: inline-block;
          overflow: hidden;
        }

        .btn-border-wrap::before {
          content: '';
          position: absolute;
          inset: 0;
          border-radius: 50px;
          padding: 2.5px;
          background: conic-gradient(from var(--border-angle), #A068FF, #070319, #A068FF, #070319, #A068FF);
          -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
          mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
          -webkit-mask-composite: xor;
          mask-composite: exclude;
          pointer-events: none;
          animation: rotate-gradient 3s linear infinite;
        }

        .btn-slide-hover-right {
          position: relative;
          overflow: hidden;
          z-index: 1;
        }

        .btn-slide-hover-right::after {
          content: '';
          position: absolute;
          inset: 0;
          background: #A068FF;
          z-index: -1;
          transform: translateX(100%);
          transition: transform 0.4s cubic-bezier(0.22, 1, 0.36, 1);
        }

        .btn-slide-hover-right:hover::after {
          transform: translateX(0);
        }
      `}</style>

        {/* Framer Infinite-Scroll 3D Grid Tunnel with Topic Cards */}
        <HeroTunnelCanvas trackRef={trackRef} />

        {/* Subtle radial backdrop behind centered text so heading and buttons stay crisp over the tunnel */}
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_48%_36%_at_50%_52%,rgba(5,5,5,0.72)_0%,transparent_100%)] z-[5]"
          aria-hidden="true"
        />

        {/* Hero Content centered cleanly in the middle of the 3D tunnel */}
        <div className="pointer-events-none relative z-10 w-full flex justify-center">
          <div className="pointer-events-none w-full max-w-[92vw] sm:max-w-[580px] lg:max-w-[640px] mx-auto flex flex-col items-center text-center">
            <TypewriterHeading />

            <div className="pointer-events-auto flex flex-col sm:flex-row items-center justify-center gap-3.5">
              <div className="btn-border-wrap">
                <Link
                  to="/contact"
                  className="btn-slide-hover-right inline-flex items-center gap-2 rounded-full bg-[#141622] px-6 py-3 text-white font-bold text-xs sm:text-sm hover:text-white transition-colors duration-300 shadow-lg cursor-pointer"
                >
                  Start Project
                  <HeroArrowRight className="w-4 h-4" />
                </Link>
              </div>

              <div className="inline-flex items-center gap-2 rounded-full bg-white/10 backdrop-blur-md border border-white/15 px-4 py-2.5 shadow-sm">
                <span className="text-base font-black text-white leading-none tracking-tight">
                  {count}k+
                </span>
                <span className="text-[10px] text-gray-300 font-bold uppercase tracking-widest">
                  Specialists
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
