const TILES = [0, 1, 2, 3, 4, 5, 6, 7, 8];

// What shows instead of the 3D: with reduced motion, without WebGL, while
// the scene downloads, and if it fails. A placeholder row of blank tiles
// until the real board arrives in #39.
export function SceneStill() {
  return (
    <div className="sceneStill" data-testid="scene-still">
      {TILES.map((tile) => (
        <span key={tile} className="sceneStillTile" />
      ))}
    </div>
  );
}
