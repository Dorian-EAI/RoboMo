import * as THREE from 'three';
import { applyEnvironmentPreset, applyRobotMaterialPreset, environmentPresets, readEnvironmentOverrides, resolveEnvironment } from '../environment-presets';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}

const scene = new THREE.Scene();
const lights = { ambient: new THREE.AmbientLight(), keyLight: new THREE.DirectionalLight(),
  fillLight: new THREE.PointLight(), rimLight: new THREE.PointLight() };
const original = JSON.stringify(environmentPresets);
for (const preset of environmentPresets) {
  const custom = resolveEnvironment(preset.id, { background: 0, keyColor: 0x123456, ambient: 0,
    keyLight: 3, fillLight: 0, rimLight: 2, ground: 0, roughness: 0 });
  applyEnvironmentPreset(scene, custom, lights);
  check((scene.background as THREE.Color).getHex() === 0 && custom.ground.roughness === 0 && custom.ground.color === 0, 'zero values');
  check(lights.keyLight.color.getHex() === 0x123456 && lights.keyLight.intensity === 3
    && lights.ambient.intensity === 0 && lights.fillLight.intensity === 0 && lights.rimLight.intensity === 2, 'lights');
  applyEnvironmentPreset(scene, resolveEnvironment(preset.id), lights);
  check((scene.background as THREE.Color).getHex() === preset.background && !!scene.fog === !!preset.fog, preset.id);
}
check(original === JSON.stringify(environmentPresets), 'presets mutated');
check(resolveEnvironment('unknown').id === 'minimal-white', 'fallback');
check(JSON.stringify(readEnvironmentOverrides({ keyLight: Infinity, ground: -1, background: 1.1, roughness: 2, invalid: 1 })) === '{}', 'invalid input');
const material = new THREE.MeshStandardMaterial();
const group = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), material));
applyRobotMaterialPreset(group, resolveEnvironment('sunset'));
applyRobotMaterialPreset(group, resolveEnvironment('minimal-white'));
check(material.emissive.getHex() === 0 && material.emissiveIntensity === 0, 'stale emission');
