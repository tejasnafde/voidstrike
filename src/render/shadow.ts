import * as THREE from 'three';

// three draws every shadow with one depth material and picks its shader from whichever
// object came first after a switch, so a new view could compile a new one in mid-fight.
// Here each kind of caster keeps its own material, and so its own shader, for good.

const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide } as const;
const shared = new Map<string, THREE.MeshDepthMaterial>();
const clipped = new WeakMap<THREE.Material, THREE.MeshDepthMaterial>();

/**
 * three hands the caster's picture to the depth material before each draw. No caster here is
 * cut out by its picture, so all it would do is ask for a second shader, in mid-fight.
 */
function depthMaterial(options: THREE.MeshDepthMaterialParameters): THREE.MeshDepthMaterial {
  return Object.defineProperty(new THREE.MeshDepthMaterial(options), 'map', { get: () => null, set() {} });
}

function depthFor(material: THREE.Material, instanced: boolean): THREE.MeshDepthMaterial {
  const side = material.shadowSide ?? SHADOW_SIDE[material.side];
  if (material.clippingPlanes?.length) {
    // The planes are part of the material's state, so these cannot be shared.
    let own = clipped.get(material);
    if (!own) {
      const made = depthMaterial({ side, clippingPlanes: material.clippingPlanes, clipShadows: true });
      clipped.set(material, (own = made));
      material.addEventListener('dispose', () => made.dispose());
    }
    return own;
  }
  const key = `${side} ${instanced}`;
  let m = shared.get(key);
  if (!m) shared.set(key, (m = depthMaterial({ side })));
  return m;
}

/** Makes a mesh cast a shadow. Call it again if its material changes. */
export function castShadow(mesh: THREE.Mesh): void {
  mesh.castShadow = true;
  mesh.customDepthMaterial = depthFor(mesh.material as THREE.Material, (mesh as THREE.InstancedMesh).isInstancedMesh === true);
}
