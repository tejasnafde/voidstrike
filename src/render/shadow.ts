import * as THREE from 'three';

// three draws every shadow with one depth material and picks its shader from whichever
// object came first after a switch, so a new view could compile a new one in mid-fight.
// Here each kind of caster keeps its own material, and so its own shader, for good.

const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide } as const;
const shared = new Map<string, THREE.MeshDepthMaterial>();
const clipped = new WeakMap<THREE.Material, THREE.MeshDepthMaterial>();

function depthFor(material: THREE.Material, instanced: boolean): THREE.MeshDepthMaterial {
  const side = material.shadowSide ?? SHADOW_SIDE[material.side];
  if (material.clippingPlanes?.length) {
    // The planes are part of the material's state, so these cannot be shared.
    let own = clipped.get(material);
    if (!own) {
      const made = new THREE.MeshDepthMaterial({ side });
      clipped.set(material, (own = made));
      material.addEventListener('dispose', () => made.dispose());
    }
    return own;
  }
  const key = `${side} ${instanced}`;
  let m = shared.get(key);
  if (!m) shared.set(key, (m = new THREE.MeshDepthMaterial({ side })));
  return m;
}

/** Makes a mesh cast a shadow. Call it again if its material changes. */
export function castShadow(mesh: THREE.Mesh): void {
  mesh.castShadow = true;
  mesh.customDepthMaterial = depthFor(mesh.material as THREE.Material, (mesh as THREE.InstancedMesh).isInstancedMesh === true);
}
