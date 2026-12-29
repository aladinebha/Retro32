/**
 * CPU-side resource table. IDs are chosen by the content owner (the core or
 * the demo) per resource kind, are stable for the session, and are never
 * silently reused: destroying an ID retires it, and creating it again is an
 * error until `resetSession()` is called (`letGo` is for a caller who promises that the same thing comes back). Every resource receives a unique
 * backend handle so GPU objects never alias.
 */

export type ResourceKind = 'atlas' | 'texture' | 'mesh';

export interface ImageData8 {
  width: number;
  height: number;
  /** RGBA8, row 0 is the top of the image. */
  data: Uint8Array<ArrayBuffer>;
}

export interface AtlasGrid {
  originX: number;
  originY: number;
  cellWidth: number;
  cellHeight: number;
  columns: number;
  frames: number;
}

export interface AtlasDesc {
  image: ImageData8;
  grid?: AtlasGrid;
}

/** A fine picture that is laid over a texture, for whoever comes so close that the texture itself is blurred. From far away nothing is seen of it. */
export interface DetailDesc {
  /** ID of the texture that is laid over it. It repeats, whatever it does elsewhere. */
  texture: number;
  /** Metres that it covers, on every side of a thing. */
  size: number;
  /** How much of it is seen, 0 to 1. */
  strength: number;
}

export interface TextureDesc {
  image: ImageData8;
  repeat: boolean;
  detail?: DetailDesc | undefined;
}

export interface MeshData {
  /** Interleaved: position xyz, normal xyz, uv, rgba8 colour (9 words). */
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
  skin?: SkinData;
}

/** What a mesh needs that bends with bones. */
export interface SkinData {
  /** For each vertex the numbers of four bones, and how much it goes with each of them: together 255. */
  bends: Uint8Array<ArrayBuffer>;
  /** For each bone the matrix (4 x 4, column by column) that takes the mesh to where that bone is at rest. */
  rest: Float32Array<ArrayBuffer>;
}

/** Bytes of `bends` for one vertex. */
export const SKIN_VERTEX_STRIDE = 8;
export const MAX_BONES = 128;

export const MESH_VERTEX_STRIDE = 36;

export interface ResourceEntry {
  kind: ResourceKind;
  id: number;
  handle: number;
  width: number;
  height: number;
  /** When it was drawn last, or made. */
  used: number;
}

export class ResourceError extends Error {}

const MAX_TEXTURE_DIMENSION = 4096;

export function validateImage(img: ImageData8): void {
  const { width, height, data } = img;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_TEXTURE_DIMENSION || height > MAX_TEXTURE_DIMENSION) {
    throw new ResourceError(`image size ${width}x${height} out of range`);
  }
  if (data.byteLength !== width * height * 4) throw new ResourceError('image data length does not match its size');
}

export function validateMesh(mesh: MeshData): void {
  const words = MESH_VERTEX_STRIDE / 4;
  if (mesh.vertices.length === 0 || mesh.vertices.length % words !== 0) throw new ResourceError('mesh vertex data has a bad length');
  if (mesh.indices.length === 0 || mesh.indices.length % 3 !== 0) throw new ResourceError('mesh index count must be a positive multiple of 3');
  const count = mesh.vertices.length / words;
  for (const i of mesh.indices) if (i >= count) throw new ResourceError(`mesh index ${i} out of range (${count} vertices)`);
  if (mesh.skin) validateSkin(mesh.skin, count);
}

function validateSkin({ bends, rest }: SkinData, count: number): void {
  const bones = rest.length / 16;
  if (!Number.isInteger(bones) || bones < 1 || bones > MAX_BONES) throw new ResourceError(`a mesh bends with 1 to ${MAX_BONES} bones`);
  if (!rest.every(Number.isFinite)) throw new ResourceError('the rest of a bone has a number that is none');
  if (bends.length !== count * SKIN_VERTEX_STRIDE) throw new ResourceError('mesh skin data has a bad length');
  for (let i = 0; i < bends.length; i += SKIN_VERTEX_STRIDE)
    for (let k = 0; k < 4; k++) if ((bends[i + k] as number) >= bones) throw new ResourceError(`mesh bone ${bends[i + k]} out of range (${bones} bones)`);
}

export function validateGrid(grid: AtlasGrid, img: ImageData8): void {
  const { originX, originY, cellWidth, cellHeight, columns, frames } = grid;
  if ([originX, originY, cellWidth, cellHeight, columns, frames].some((v) => !Number.isInteger(v) || v < 0))
    throw new ResourceError('atlas grid values must be integers >= 0');
  if (cellWidth === 0 || cellHeight === 0 || columns === 0 || frames === 0) throw new ResourceError('atlas grid must have non-zero cells, columns and frames');
  const rows = Math.ceil(frames / columns);
  if (originX + Math.min(columns, frames) * cellWidth > img.width || originY + rows * cellHeight > img.height)
    throw new ResourceError('atlas grid exceeds the image');
}

/** Source rectangle of a grid frame, or undefined when out of range. */
export function gridFrameRect(grid: AtlasGrid, index: number): [number, number, number, number] | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= grid.frames) return undefined;
  return [
    grid.originX + (index % grid.columns) * grid.cellWidth,
    grid.originY + Math.floor(index / grid.columns) * grid.cellHeight,
    grid.cellWidth,
    grid.cellHeight,
  ];
}

export class ResourceTable {
  private live = new Map<string, ResourceEntry>();
  private retired = new Set<string>();
  private nextHandle = 1;
  /** Increments on every create/destroy; useful for diagnostics. */
  generation = 0;

  private static key(kind: ResourceKind, id: number): string {
    return `${kind}:${id}`;
  }

  /**
   * Checks that an ID may be created and assigns it a backend handle without
   * registering it. Call `commit` once the GPU upload succeeded; a failed
   * upload leaves the table unchanged.
   */
  prepare(kind: ResourceKind, id: number, width: number, height: number): ResourceEntry {
    if (!Number.isInteger(id) || id < 1 || id > 0xffffffff) throw new ResourceError(`${kind} id ${id} must be an integer in 1..2^32-1`);
    const key = ResourceTable.key(kind, id);
    if (this.live.has(key)) throw new ResourceError(`${kind} ${id} already exists`);
    if (this.retired.has(key)) throw new ResourceError(`${kind} ${id} was destroyed and may not be reused this session`);
    return { kind, id, handle: this.nextHandle++, width, height, used: performance.now() };
  }

  commit(entry: ResourceEntry): ResourceEntry {
    const key = ResourceTable.key(entry.kind, entry.id);
    if (this.live.has(key) || this.retired.has(key)) throw new ResourceError(`${entry.kind} ${entry.id} cannot be committed twice`);
    this.live.set(key, entry);
    this.generation++;
    return entry;
  }

  /** `prepare` + `commit` in one step (no upload in between). */
  create(kind: ResourceKind, id: number, width: number, height: number): ResourceEntry {
    return this.commit(this.prepare(kind, id, width, height));
  }

  destroy(kind: ResourceKind, id: number): ResourceEntry {
    const key = ResourceTable.key(kind, id);
    const entry = this.live.get(key);
    if (!entry) throw new ResourceError(`${kind} ${id} does not exist`);
    this.live.delete(key);
    this.retired.add(key);
    this.generation++;
    return entry;
  }

  /** Frees an ID whose thing may come back later: the caller promises that it is the same thing then. */
  letGo(kind: ResourceKind, id: number): ResourceEntry {
    const entry = this.destroy(kind, id);
    this.retired.delete(ResourceTable.key(kind, id));
    return entry;
  }

  get(kind: ResourceKind, id: number): ResourceEntry | undefined {
    return this.live.get(ResourceTable.key(kind, id));
  }

  has(kind: ResourceKind, id: number): boolean {
    return this.live.has(ResourceTable.key(kind, id));
  }

  get size(): number {
    return this.live.size;
  }

  /** All live entries, for teardown. */
  entries(): ResourceEntry[] {
    return [...this.live.values()];
  }

  /** Forgets every ID, including retired ones. The caller must free GPU objects first. */
  resetSession(): void {
    this.live.clear();
    this.retired.clear();
    this.generation++;
  }
}
