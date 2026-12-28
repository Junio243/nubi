import { describe, expect, it } from "vitest";
import { Mesh, MeshLambertMaterial, type BufferGeometry } from "three";
import { sculptCompanion, type Look3D } from "../components/companion3d";

const nubi: Look3D = {
  species: "cloud", color: "#9785ee", eyes: "default", mouth: "smile",
  accessory: "antenna", activity: "birth", animated: false,
};

function fibres(look: Look3D, detailed: boolean) {
  const rig = sculptCompanion(look, detailed);
  const result: BufferGeometry[] = [];
  rig.root.traverse(part => {
    if (part instanceof Mesh && part.material instanceof MeshLambertMaterial) {
      result.push(part.geometry);
    }
  });
  rig.dispose();
  return result;
}

describe("plush companions", () => {
  it("shares the short coat across poses and omits it in the room", () => {
    const coat = fibres(nubi, true);
    const another = fibres({ ...nubi, activity: "resting" }, true);
    expect(coat.length).toBeGreaterThan(0);
    expect(another[0]).toBe(coat[0]);
    expect(fibres(nubi, false)).toHaveLength(0);
    for (const geometry of new Set(coat)) {
      geometry.computeBoundingSphere();
      expect(geometry.boundingSphere!.radius).toBeLessThan(1.3);
    }
  });

  for (const species of ["cloud", "bunny", "fox", "cat", "bear"] as const) {
    it("keeps independent ears and paws for " + species, () => {
      const rig = sculptCompanion({ ...nubi, species });
      expect(rig.ears).toHaveLength(2);
      expect(rig.arms).toHaveLength(2);
      expect(rig.feet).toHaveLength(2);
      expect(rig.lids).toHaveLength(0);
      expect(rig.ears[0].parent).toBe(rig.head);
      expect(rig.feet[0].parent).toBe(rig.body);
      rig.dispose();
    });
  }
});
