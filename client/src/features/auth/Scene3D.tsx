import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * Floating glass envelope with orbiting accent shapes — the 3D hero for sign-in / setup.
 * Pure three.js (no React renderer). Pauses when hidden, honours reduced motion.
 */
export default function Scene3D({ className }: { className?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const dark = document.documentElement.classList.contains('dark');
    const reduce = document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = dark ? 1.05 : 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    camera.position.set(0, 0, 11);

    const group = new THREE.Group();
    scene.add(group);

    // Envelope body: rounded rectangle, extruded & bevelled.
    const w = 4.2;
    const h = 2.8;
    const r = 0.38;
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2 + r, -h / 2);
    shape.lineTo(w / 2 - r, -h / 2);
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    shape.lineTo(w / 2, h / 2 - r);
    shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    shape.lineTo(-w / 2 + r, h / 2);
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    shape.lineTo(-w / 2, -h / 2 + r);
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 8, curveSegments: 24 });
    bodyGeo.center();
    const glass = new THREE.MeshPhysicalMaterial({
      color: dark ? 0xbcd7ff : 0xffffff,
      metalness: 0,
      roughness: 0.08,
      transmission: 1,
      thickness: 1.4,
      ior: 1.45,
      iridescence: 0.9,
      iridescenceIOR: 1.3,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      attenuationColor: new THREE.Color(0x8fc4ff),
      attenuationDistance: 3.5,
      envMapIntensity: 1.3,
    });
    const body = new THREE.Mesh(bodyGeo, glass);
    group.add(body);

    // Flap: a V made of a thin extruded tube.
    const flapCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-w / 2 + 0.25, h / 2 - 0.25, 0.25),
      new THREE.Vector3(0, -0.15, 0.32),
      new THREE.Vector3(w / 2 - 0.25, h / 2 - 0.25, 0.25),
    ], false, 'catmullrom', 0.02);
    const flap = new THREE.Mesh(
      new THREE.TubeGeometry(flapCurve, 64, 0.075, 16, false),
      new THREE.MeshPhysicalMaterial({ color: 0x0a84ff, roughness: 0.2, metalness: 0.1, clearcoat: 1, emissive: 0x0a4fff, emissiveIntensity: 0.25 }),
    );
    group.add(flap);

    // Orbiting accent shapes.
    const accents = [0x0a84ff, 0xaf52de, 0xff9f0a, 0x30d158, 0xff375f];
    const orbiters: { mesh: THREE.Mesh; radius: number; speed: number; phase: number; tilt: number }[] = [];
    const geos = [new THREE.IcosahedronGeometry(0.34, 2), new THREE.TorusGeometry(0.28, 0.11, 24, 64), new THREE.SphereGeometry(0.26, 48, 48), new THREE.OctahedronGeometry(0.3, 0)];
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: accents[i % accents.length],
        roughness: 0.18,
        metalness: 0.15,
        clearcoat: 1,
        clearcoatRoughness: 0.1,
        sheen: 1,
        sheenColor: new THREE.Color(0xffffff),
      });
      const mesh = new THREE.Mesh(geos[i % geos.length], mat);
      scene.add(mesh);
      orbiters.push({ mesh, radius: 3.2 + (i % 3) * 0.55, speed: 0.18 + i * 0.035, phase: (i / 7) * Math.PI * 2, tilt: (i % 2 ? 1 : -1) * (0.35 + i * 0.05) });
    }

    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(4, 6, 8);
    scene.add(key, new THREE.AmbientLight(0xffffff, dark ? 0.25 : 0.5));

    const pointer = { x: 0, y: 0 };
    const onPointer = (e: PointerEvent) => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', onPointer);

    const resize = () => {
      const { clientWidth, clientHeight } = host;
      renderer.setSize(clientWidth, clientHeight, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = clientWidth / Math.max(1, clientHeight);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    const clock = new THREE.Clock();
    let raf = 0;
    const tick = () => {
      const t = clock.getElapsedTime();
      const motion = reduce ? 0 : 1;
      group.rotation.y += (pointer.x * 0.45 + Math.sin(t * 0.4) * 0.18 * motion - group.rotation.y) * 0.05;
      group.rotation.x += (pointer.y * 0.25 + Math.cos(t * 0.3) * 0.08 * motion - group.rotation.x) * 0.05;
      group.position.y = Math.sin(t * 0.8) * 0.12 * motion;
      for (const o of orbiters) {
        const a = o.phase + t * o.speed * motion;
        o.mesh.position.set(Math.cos(a) * o.radius, Math.sin(a) * o.radius * 0.55 + Math.sin(a * 2) * o.tilt * 0.4, Math.sin(a) * 1.6);
        o.mesh.rotation.x = t * 0.6 * motion;
        o.mesh.rotation.y = t * 0.4 * motion;
      }
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(tick);
    };
    document.addEventListener('visibilitychange', onVisibility);
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onPointer);
      ro.disconnect();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach((m) => m.dispose());
        }
      });
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={hostRef} className={className} aria-hidden />;
}
