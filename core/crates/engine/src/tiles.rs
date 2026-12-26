//! Tile maps: a grid of pictures from one sheet, kept in chunks.
//!
//! A map is as large as what is painted on it. Its tiles live in chunks of
//! [`CHUNK`] by [`CHUNK`] cells, so a change of one tile changes one chunk,
//! an empty stretch costs nothing, and drawing and collision look only at
//! the chunks they need. Chunks are shared between the project and the world
//! (and between maps spawned from one prefab) until a script changes one.
//!
//! The entity's position is the top-left corner of cell (0, 0). A map is
//! drawn upright: the entity's rotation and scale are not used, as with
//! colliders. A tile is as large as its frame and starts at the top-left
//! corner of its cell; a frame that is larger than the cell covers the cells
//! to its right and below.
//!
//! A tile is solid where the sheet says that its frame is (`frameData.bounds`
//! of the frame, or `bounds` of the sheet), so a tile set is marked once and
//! every map that uses it follows.
//!
//! A tile moves where the sheet names a clip for its frame (`frameData.clip`):
//! all tiles with that frame show the same picture of the clip at one time, as
//! long as the game runs. It is only drawn so: the tile, and where it is solid,
//! stay what they are.

use crate::components::AssetHandle;
use crate::math::{self, Vec2};
use alloc::rc::Rc;
use alloc::vec::Vec;

/// Cells along each side of a chunk.
pub const CHUNK: i32 = 16;
/// Tiles of a chunk, row by row.
pub const CHUNK_TILES: usize = 256;
/// Most chunks of one map (262,144 tiles).
pub const MAX_CHUNKS: usize = 1024;
/// Chunks sit at -1024..=1023 on both axes.
pub const CHUNK_REACH: i32 = 1024;
/// Most chunks that scripts may have changed or added at one time.
pub const MAX_CHANGED_CHUNKS: usize = 4096;

/// A cell without a tile.
pub const EMPTY: i16 = -1;

/// A rectangle in world units, or relative to a cell: min x, min y, max x, max y.
pub type Rect = [f32; 4];

/// Where the frames of a sheet are solid when they are used as tiles, relative
/// to the top-left corner of the frame. A tile is solid only where it has a
/// picture: the part outside of the frame is cut off when the sheet loads.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Solids {
    /// The solid part of every frame that says nothing itself.
    pub all: Option<Rect>,
    /// Frames that say it themselves (none: not solid), sorted by frame.
    pub frames: Vec<(u32, Option<Rect>)>,
}

impl Solids {
    pub fn get(&self, frame: u32) -> Option<Rect> {
        match self.frames.binary_search_by(|f| f.0.cmp(&frame)) {
            Ok(i) => self.frames[i].1,
            Err(_) => self.all,
        }
    }

    /// The smallest rectangle around every solid part; none when no frame is solid.
    fn reach(&self) -> Option<Rect> {
        self.frames
            .iter()
            .filter_map(|f| f.1)
            .chain(self.all)
            .reduce(|a, b| {
                [
                    math::min(a[0], b[0]),
                    math::min(a[1], b[1]),
                    math::max(a[2], b[2]),
                    math::max(a[3], b[3]),
                ]
            })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Chunk {
    /// Where the chunk sits, in chunks.
    pub x: i32,
    pub y: i32,
    /// Frame numbers, row by row; [`EMPTY`] where there is no tile.
    tiles: [i16; CHUNK_TILES],
    /// How many cells have a tile.
    filled: u16,
    /// Sum of a mix of every tile and its place: the state hash reads this
    /// number instead of 256 tiles.
    digest: u64,
}

/// A 64-bit mix (the finaliser of SplitMix64) of a place and its tile.
fn mix(index: usize, tile: i16) -> u64 {
    let mut z = ((index as u64) << 16 | u64::from(tile as u16)).wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

impl Chunk {
    pub fn new(x: i32, y: i32, tiles: [i16; CHUNK_TILES]) -> Chunk {
        Chunk {
            x,
            y,
            filled: tiles.iter().filter(|&&t| t != EMPTY).count() as u16,
            digest: tiles
                .iter()
                .enumerate()
                .fold(0, |d, (i, &t)| d.wrapping_add(mix(i, t))),
            tiles,
        }
    }

    pub fn tiles(&self) -> &[i16; CHUNK_TILES] {
        &self.tiles
    }

    pub fn digest(&self) -> u64 {
        self.digest
    }

    fn set(&mut self, index: usize, tile: i16) {
        let Some(slot) = self.tiles.get_mut(index) else {
            return;
        };
        let was = *slot;
        *slot = tile;
        self.digest = self
            .digest
            .wrapping_sub(mix(index, was))
            .wrapping_add(mix(index, tile));
        match (was == EMPTY, tile == EMPTY) {
            (true, false) => self.filled += 1,
            (false, true) => self.filled -= 1,
            _ => {}
        }
    }
}

/// The chunk a cell is in, and the cell's place inside it.
fn locate(column: i32, row: i32) -> (i32, i32, usize) {
    (
        column.div_euclid(CHUNK),
        row.div_euclid(CHUNK),
        (row.rem_euclid(CHUNK) * CHUNK + column.rem_euclid(CHUNK)) as usize,
    )
}

#[derive(Clone, Debug, PartialEq)]
pub struct Tilemap2D {
    pub atlas: AssetHandle,
    /// Which of the sheet's palettes it wears, from 1; 0 is its own colours.
    pub palette: u16,
    /// Width and height of a cell in world units.
    pub cell: [u16; 2],
    pub layer: i16,
    pub order: i16,
    pub tint: u32,
    pub visible: bool,
    /// Solid tiles stop characters and rays.
    pub solid: bool,
    pub solids: Rc<Solids>,
    /// Sorted by (y, x).
    chunks: Vec<Rc<Chunk>>,
    /// Chunks that scripts have changed or added.
    changed: Vec<(i32, i32)>,
}

/// Why a tile was not set.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SetError {
    /// The cell is outside of what a map can hold.
    TooFar,
    /// The map has as many chunks as it can hold.
    TooMany,
}

impl Tilemap2D {
    /// A map without tiles.
    pub fn new(atlas: AssetHandle, cell: [u16; 2], solids: Rc<Solids>) -> Tilemap2D {
        Tilemap2D {
            atlas,
            palette: 0,
            cell,
            layer: 0,
            order: 0,
            tint: retro32_frame_packet::rgba(255, 255, 255, 255),
            visible: true,
            solid: true,
            solids,
            chunks: Vec::new(),
            changed: Vec::new(),
        }
    }

    /// Adds a chunk while a project loads. Returns false when there is one at its place already.
    pub(crate) fn add_chunk(&mut self, chunk: Chunk) -> bool {
        match self.find(chunk.x, chunk.y) {
            Ok(_) => false,
            Err(i) => {
                self.chunks.insert(i, Rc::new(chunk));
                true
            }
        }
    }

    fn find(&self, x: i32, y: i32) -> Result<usize, usize> {
        self.chunks.binary_search_by(|c| (c.y, c.x).cmp(&(y, x)))
    }

    pub fn chunks(&self) -> impl Iterator<Item = &Chunk> {
        self.chunks.iter().map(|c| &**c)
    }

    pub fn chunk_count(&self) -> usize {
        self.chunks.len()
    }

    /// How many chunks scripts have changed or added.
    pub(crate) fn changed_count(&self) -> usize {
        self.changed.len()
    }

    /// How many cells have a tile.
    pub fn tile_count(&self) -> usize {
        self.chunks.iter().map(|c| usize::from(c.filled)).sum()
    }

    /// The tile of a cell, or [`EMPTY`].
    pub fn get(&self, column: i32, row: i32) -> i16 {
        let (x, y, i) = locate(column, row);
        match self.find(x, y) {
            Ok(c) => self.chunks[c].tiles.get(i).copied().unwrap_or(EMPTY),
            Err(_) => EMPTY,
        }
    }

    /// Whether setting this cell to `tile` needs a chunk of the map's own:
    /// one that scripts have not changed or added yet.
    pub(crate) fn needs_chunk(&self, column: i32, row: i32, tile: i16) -> bool {
        let (x, y, _) = locate(column, row);
        self.get(column, row) != tile && self.changed.binary_search(&(y, x)).is_err()
    }

    /// Puts a tile into a cell, or takes it out with [`EMPTY`]. The caller
    /// has checked that the sheet has the frame.
    pub fn set(&mut self, column: i32, row: i32, tile: i16) -> Result<(), SetError> {
        let (x, y, i) = locate(column, row);
        if !(-CHUNK_REACH..CHUNK_REACH).contains(&x) || !(-CHUNK_REACH..CHUNK_REACH).contains(&y) {
            return Err(SetError::TooFar);
        }
        if self.get(column, row) == tile {
            return Ok(());
        }
        let at = match self.find(x, y) {
            Ok(at) => at,
            Err(at) => {
                if self.chunks.len() >= MAX_CHUNKS {
                    return Err(SetError::TooMany);
                }
                self.chunks
                    .insert(at, Rc::new(Chunk::new(x, y, [EMPTY; CHUNK_TILES])));
                at
            }
        };
        Rc::make_mut(&mut self.chunks[at]).set(i, tile);
        if let Err(k) = self.changed.binary_search(&(y, x)) {
            self.changed.insert(k, (y, x));
        }
        Ok(())
    }

    /// The cell at a point, for a map whose entity is at `origin`. Points
    /// far outside of every map give the last cell on that side.
    pub fn cell_at(&self, origin: Vec2, point: Vec2) -> (i32, i32) {
        (
            cell_index(point.x - origin.x, self.cell[0]),
            cell_index(point.y - origin.y, self.cell[1]),
        )
    }

    /// Calls `f` with the chunks whose cells lie in columns `c0..=c1` and rows
    /// `r0..=r1`, by row of chunks and then from left to right, until it
    /// returns false. Returns whether it went through all of them.
    fn chunks_in<'a>(
        &'a self,
        (c0, r0, c1, r1): (i32, i32, i32, i32),
        mut f: impl FnMut(&'a Chunk) -> bool,
    ) -> bool {
        let (x0, x1) = (c0.div_euclid(CHUNK), c1.div_euclid(CHUNK));
        let (y0, y1) = (r0.div_euclid(CHUNK), r1.div_euclid(CHUNK));
        let mut i = self.chunks.partition_point(|c| (c.y, c.x) < (y0, x0));
        while let Some(c) = self.chunks.get(i) {
            if c.y > y1 {
                break;
            }
            if c.x < x0 {
                // The rest of this row of chunks that lies to the left.
                i += self.chunks[i..].partition_point(|k| (k.y, k.x) < (c.y, x0));
            } else if c.x > x1 {
                i += self.chunks[i..].partition_point(|k| (k.y, k.x) < (c.y + 1, x0));
            } else {
                if !f(c) {
                    return false;
                }
                i += 1;
            }
        }
        true
    }

    /// Calls `f` with the solid part (in world units) of every tile that may
    /// touch `area`, for a map at `origin`, until it returns false.
    pub fn solids_near(&self, origin: Vec2, area: Rect, mut f: impl FnMut(Rect) -> bool) {
        if !self.solid || self.chunks.is_empty() {
            return;
        }
        let Some(reach) = self.solids.reach() else {
            return;
        };
        let (cw, ch) = (f32::from(self.cell[0]), f32::from(self.cell[1]));
        // A tile in column c is solid somewhere from c * cw + reach.min to c * cw + reach.max.
        let c0 = cell_index_up(area[0] - origin.x - reach[2], self.cell[0]);
        let r0 = cell_index_up(area[1] - origin.y - reach[3], self.cell[1]);
        let c1 = cell_index(area[2] - origin.x - reach[0], self.cell[0]);
        let r1 = cell_index(area[3] - origin.y - reach[1], self.cell[1]);
        self.chunks_in((c0, r0, c1, r1), |chunk| {
            if chunk.filled == 0 {
                return true;
            }
            let (left, top) = (chunk.x * CHUNK, chunk.y * CHUNK);
            for r in r0.max(top)..=r1.min(top + CHUNK - 1) {
                for c in c0.max(left)..=c1.min(left + CHUNK - 1) {
                    let t = chunk.tiles[((r - top) * CHUNK + c - left) as usize];
                    let Some(s) = u32::try_from(t).ok().and_then(|t| self.solids.get(t)) else {
                        continue;
                    };
                    let x = origin.x + c as f32 * cw;
                    let y = origin.y + r as f32 * ch;
                    if !f([x + s[0], y + s[1], x + s[2], y + s[3]]) {
                        return false;
                    }
                }
            }
            true
        });
    }

    /// The first and last chunk on both axes: first x, first y, last x, last y.
    pub(crate) fn chunk_extent(&self) -> Option<(i32, i32, i32, i32)> {
        let (first, last) = (self.chunks.first()?, self.chunks.last()?);
        let (x0, x1) = self
            .chunks
            .iter()
            .fold((i32::MAX, i32::MIN), |(a, b), c| (a.min(c.x), b.max(c.x)));
        Some((x0, first.y, x1, last.y))
    }

    /// A rectangle in world units, for a map at `origin`, that holds every
    /// solid part; none when there is nothing solid.
    pub(crate) fn solid_area(&self, origin: Vec2) -> Option<Rect> {
        let reach = self.solids.reach()?;
        let (x0, y0, x1, y1) = self.chunk_extent()?;
        let (cw, ch) = (f32::from(self.cell[0]), f32::from(self.cell[1]));
        let side = CHUNK as f32;
        Some([
            origin.x + x0 as f32 * side * cw + reach[0],
            origin.y + y0 as f32 * side * ch + reach[1],
            origin.x + (x1 + 1) as f32 * side * cw + reach[2],
            origin.y + (y1 + 1) as f32 * side * ch + reach[3],
        ])
    }

    /// Calls `f(column, row, frame)` for every tile in columns `c0..=c1` and
    /// rows `r0..=r1`, row by row and from left to right, until it returns
    /// false.
    pub fn tiles_in(
        &self,
        (c0, r0, c1, r1): (i32, i32, i32, i32),
        mut f: impl FnMut(i32, i32, u32) -> bool,
    ) {
        if c1 < c0 || r1 < r0 {
            return;
        }
        let mut row: Vec<&Chunk> = Vec::new();
        let (y0, y1) = (r0.div_euclid(CHUNK), r1.div_euclid(CHUNK));
        for y in y0.max(-CHUNK_REACH)..=y1.min(CHUNK_REACH - 1) {
            let top = y * CHUNK;
            row.clear();
            self.chunks_in((c0, top, c1, top), |c| {
                if c.filled > 0 {
                    row.push(c);
                }
                true
            });
            if row.is_empty() {
                continue;
            }
            for r in r0.max(top)..=r1.min(top + CHUNK - 1) {
                for chunk in &row {
                    let left = chunk.x * CHUNK;
                    for c in c0.max(left)..=c1.min(left + CHUNK - 1) {
                        let t = chunk.tiles[((r - top) * CHUNK + c - left) as usize];
                        if let Ok(t) = u32::try_from(t)
                            && !f(c, r, t)
                        {
                            return;
                        }
                    }
                }
            }
        }
    }

    /// The cells that hold every tile: first column, first row, last column,
    /// last row; none for a map without tiles.
    pub fn extent(&self) -> Option<(i32, i32, i32, i32)> {
        let mut out: Option<(i32, i32, i32, i32)> = None;
        for chunk in self.chunks.iter().filter(|c| c.filled > 0) {
            for (i, _) in chunk.tiles.iter().enumerate().filter(|(_, t)| **t != EMPTY) {
                let c = chunk.x * CHUNK + i as i32 % CHUNK;
                let r = chunk.y * CHUNK + i as i32 / CHUNK;
                out = Some(match out {
                    None => (c, r, c, r),
                    Some((c0, r0, c1, r1)) => (c0.min(c), r0.min(r), c1.max(c), r1.max(r)),
                });
            }
        }
        out
    }
}

/// The index of the cell that is `offset` world units from cell 0, kept to
/// what a map can hold (one cell more on each side).
pub fn cell_index(offset: f32, size: u16) -> i32 {
    const FAR: f32 = (CHUNK_REACH * CHUNK) as f32;
    let i = math::floor(offset / f32::from(size.max(1)));
    // A NaN is not less than anything: `clamp` keeps it, and the cast makes it 0.
    math::clamp(i, -FAR - 1.0, FAR) as i32
}

/// The index of the first cell that starts at or after `offset`, kept to what
/// a map can hold as in [`cell_index`].
pub fn cell_index_up(offset: f32, size: u16) -> i32 {
    -cell_index(-offset, size)
}

/// How far a layer is moved when it is drawn: it follows the camera only in
/// part, may be repeated for ever, and may scroll by itself. It carries the
/// entity's own pictures and those of everything under it. Only the picture
/// changes: colliders stay where the entities are.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Parallax2D {
    /// How much of the camera's movement moves the layer across the screen:
    /// 1 is a part of the level, 0 stays still on the screen.
    pub factor: Vec2,
    /// The layer is drawn again every so many world units; 0 is never.
    pub repeat: Vec2,
    /// World units per second that the layer moves by itself.
    pub scroll: Vec2,
    /// How far it has scrolled (kept within one repeat).
    pub scrolled: Vec2,
}

impl Parallax2D {
    /// Moves the layer by one step of `dt` seconds.
    pub(crate) fn advance(&mut self, dt: f32) {
        self.scrolled = Vec2::new(
            wrap(self.scrolled.x + self.scroll.x * dt, self.repeat.x),
            wrap(self.scrolled.y + self.scroll.y * dt, self.repeat.y),
        );
    }

    /// Where the layer is drawn, relative to where it stands: `centre` is the
    /// middle of the view, `home` where it is when the level's corner (0, 0)
    /// is the corner of the picture, and `behind` the part of a step (in
    /// seconds) that the picture is behind the simulation.
    pub(crate) fn offset(&self, centre: Vec2, home: Vec2, behind: f32) -> Vec2 {
        let far = centre - home;
        Vec2::new(
            far.x * (1.0 - self.factor.x) + self.scrolled.x - self.scroll.x * behind,
            far.y * (1.0 - self.factor.y) + self.scrolled.y - self.scroll.y * behind,
        )
    }
}

/// Keeps a scrolled distance within one repeat, so it stays exact for ever.
fn wrap(v: f32, repeat: f32) -> f32 {
    if repeat > 0.0 {
        v - math::floor(v / repeat) * repeat
    } else {
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solids(all: Option<Rect>, frames: &[(u32, Rect)]) -> Rc<Solids> {
        Rc::new(Solids {
            all,
            frames: frames.iter().map(|&(f, r)| (f, Some(r))).collect(),
        })
    }

    const FULL: Rect = [0.0, 0.0, 16.0, 16.0];

    fn map(all: Option<Rect>, frames: &[(u32, Rect)]) -> Tilemap2D {
        Tilemap2D::new(1, [16, 16], solids(all, frames))
    }

    fn near(m: &Tilemap2D, at: Vec2, area: Rect) -> Vec<Rect> {
        let mut out = Vec::new();
        m.solids_near(at, area, |r| {
            out.push(r);
            true
        });
        out
    }

    #[test]
    fn cells_on_both_sides_of_zero_keep_their_tiles() {
        let mut m = map(None, &[]);
        for (i, (c, r)) in [
            (0, 0),
            (15, 15),
            (16, 0),
            (-1, 0),
            (-16, -16),
            (-17, 40),
            (300, -300),
        ]
        .into_iter()
        .enumerate()
        {
            m.set(c, r, i as i16 + 1).unwrap();
            assert_eq!(m.get(c, r), i as i16 + 1, "cell {c}, {r}");
        }
        assert_eq!(m.get(1, 0), EMPTY);
        assert_eq!(m.tile_count(), 7);
        assert_eq!(m.extent(), Some((-17, -300, 300, 40)));
        let places: Vec<(i32, i32)> = m.chunks().map(|c| (c.y, c.x)).collect();
        let mut sorted = places.clone();
        sorted.sort_unstable();
        assert_eq!(places, sorted, "chunks stay sorted by row and column");
        m.set(300, -300, EMPTY).unwrap();
        assert_eq!(m.tile_count(), 6);
        assert_eq!(m.get(300, -300), EMPTY);
    }

    #[test]
    fn a_digest_says_what_the_tiles_are_and_not_how_they_came_there() {
        let mut a = Chunk::new(0, 0, [EMPTY; CHUNK_TILES]);
        let mut b = a.clone();
        a.set(3, 7);
        a.set(200, 9);
        b.set(200, 1);
        b.set(3, 7);
        assert_ne!(a.digest(), b.digest());
        b.set(200, 9);
        assert_eq!(a, b);
        assert_eq!(a, Chunk::new(0, 0, *a.tiles()));
        // The same two tiles at each other's places are another picture.
        let mut c = Chunk::new(0, 0, [EMPTY; CHUNK_TILES]);
        c.set(3, 9);
        c.set(200, 7);
        assert_ne!(a.digest(), c.digest());
    }

    #[test]
    fn a_changed_chunk_is_a_copy_and_the_others_stay_shared() {
        let mut original = map(None, &[]);
        for c in [0, 16, 32] {
            original.set(c, 0, 1).unwrap();
        }
        let mut spawned = original.clone();
        spawned.changed.clear();
        assert!(spawned.needs_chunk(17, 3, 5));
        spawned.set(17, 3, 5).unwrap();
        assert_eq!(original.get(17, 3), EMPTY);
        assert_eq!(spawned.get(17, 3), 5);
        assert!(Rc::ptr_eq(&original.chunks[0], &spawned.chunks[0]));
        assert!(!Rc::ptr_eq(&original.chunks[1], &spawned.chunks[1]));
        assert!(Rc::ptr_eq(&original.chunks[2], &spawned.chunks[2]));
        assert_eq!(spawned.changed_count(), 1);
        assert!(!spawned.needs_chunk(18, 3, 5), "the copy is its own now");
        assert!(!spawned.needs_chunk(0, 0, 1), "nothing would change");
    }

    #[test]
    fn the_edges_of_a_map_are_kept() {
        let mut m = map(None, &[]);
        let last = CHUNK_REACH * CHUNK - 1;
        assert_eq!(m.set(last, last, 1), Ok(()));
        assert_eq!(m.set(-last - 1, -last - 1, 1), Ok(()));
        assert_eq!(m.set(last + 1, 0, 1), Err(SetError::TooFar));
        assert_eq!(m.set(0, -last - 2, 1), Err(SetError::TooFar));
        assert_eq!(m.set(i32::MAX, i32::MIN, 1), Err(SetError::TooFar));
        assert_eq!(m.get(i32::MAX, i32::MIN), EMPTY);
        let mut full = map(None, &[]);
        for i in 0..MAX_CHUNKS as i32 {
            full.set(i % 64 * CHUNK, i / 64 * CHUNK, 1).unwrap();
        }
        assert_eq!(full.set(0, 100 * CHUNK, 1), Err(SetError::TooMany));
        assert_eq!(
            full.set(1, 0, 2),
            Ok(()),
            "chunks that are there still change"
        );
    }

    #[test]
    fn solid_parts_come_from_the_frame_or_the_sheet() {
        let slab = [0.0, 8.0, 16.0, 16.0];
        let mut m = map(None, &[(1, FULL), (2, slab)]);
        m.set(2, 3, 1).unwrap();
        m.set(3, 3, 2).unwrap();
        m.set(4, 3, 5).unwrap(); // not solid
        let at = Vec2::new(100.0, -8.0);
        let all = [0.0, -1000.0, 1000.0, 1000.0];
        assert_eq!(
            near(&m, at, all),
            [[132.0, 40.0, 148.0, 56.0], [148.0, 48.0, 164.0, 56.0]]
        );
        assert_eq!(
            near(&m, at, [150.0, 50.0, 151.0, 51.0]),
            [[148.0, 48.0, 164.0, 56.0]],
            "only what is near"
        );
        m.solid = false;
        assert_eq!(near(&m, at, all), [[0.0; 4]; 0]);
        // A sheet-wide solid part, and one frame that differs.
        let mut m = map(Some(FULL), &[(2, slab)]);
        m.set(0, 0, 0).unwrap();
        m.set(1, 0, 2).unwrap();
        assert_eq!(
            near(&m, Vec2::ZERO, all),
            [[0.0, 0.0, 16.0, 16.0], [16.0, 8.0, 32.0, 16.0]]
        );
    }

    #[test]
    fn solid_parts_that_stick_out_of_their_cell_are_found_from_outside() {
        // A tree: its trunk is below and to the right of its cell.
        let mut m = map(
            None,
            &[(0, [20.0, 40.0, 30.0, 60.0]), (1, [-9.0, -9.0, 1.0, 1.0])],
        );
        m.set(0, 0, 0).unwrap();
        assert_eq!(
            near(&m, Vec2::ZERO, [25.0, 50.0, 26.0, 51.0]),
            [[20.0, 40.0, 30.0, 60.0]]
        );
        m.set(0, 0, 1).unwrap();
        assert!(near(&m, Vec2::ZERO, [-5.0, -5.0, -4.0, -4.0]).contains(&[-9.0, -9.0, 1.0, 1.0]));
    }

    /// Reference for the chunk walk: look at every cell.
    #[test]
    fn walking_the_chunks_finds_what_looking_at_every_cell_finds() {
        let mut rng = crate::rng::Pcg32::new(5, 9);
        for _ in 0..40 {
            let mut m = map(Some(FULL), &[]);
            for _ in 0..200 {
                let (c, r) = (rng.below(120) as i32 - 60, rng.below(90) as i32 - 45);
                m.set(c, r, rng.below(5) as i16 - 1).unwrap();
            }
            let (c0, r0) = (rng.below(140) as i32 - 70, rng.below(110) as i32 - 55);
            let (c1, r1) = (c0 + rng.below(80) as i32, r0 + rng.below(60) as i32);
            let mut found = Vec::new();
            m.tiles_in((c0, r0, c1, r1), |c, r, t| {
                found.push((r, c, t));
                true
            });
            let mut brute = Vec::new();
            for r in r0..=r1 {
                for c in c0..=c1 {
                    if let Ok(t) = u32::try_from(m.get(c, r)) {
                        brute.push((r, c, t));
                    }
                }
            }
            assert_eq!(found, brute);
            // The same cells as solids: an area that reaches a quarter into them.
            let area = [
                c0 as f32 * 16.0 + 4.0,
                r0 as f32 * 16.0 + 4.0,
                c1 as f32 * 16.0 + 4.0,
                r1 as f32 * 16.0 + 4.0,
            ];
            let mut touching: Vec<(i32, i32)> = near(&m, Vec2::ZERO, area)
                .iter()
                .filter(|b| b[0] < area[2] && b[2] > area[0] && b[1] < area[3] && b[3] > area[1])
                .map(|b| ((b[1] / 16.0) as i32, (b[0] / 16.0) as i32))
                .collect();
            touching.sort_unstable();
            let cells: Vec<(i32, i32)> = brute.iter().map(|&(r, c, _)| (r, c)).collect();
            assert_eq!(touching, cells);
        }
    }

    #[test]
    fn a_walk_stops_when_it_is_told_to() {
        let mut m = map(Some(FULL), &[]);
        for c in 0..40 {
            m.set(c, 0, 1).unwrap();
        }
        let mut seen = 0;
        m.tiles_in((0, 0, 100, 100), |_, _, _| {
            seen += 1;
            seen < 5
        });
        assert_eq!(seen, 5);
        let mut seen = 0;
        m.solids_near(Vec2::ZERO, [0.0, 0.0, 1.0e9, 1.0e9], |_| {
            seen += 1;
            seen < 20
        });
        assert_eq!(seen, 20);
    }

    #[test]
    fn cells_of_points_and_numbers_that_are_none() {
        let m = map(None, &[]);
        let at = Vec2::new(10.0, 20.0);
        assert_eq!(m.cell_at(at, Vec2::new(10.0, 20.0)), (0, 0));
        assert_eq!(m.cell_at(at, Vec2::new(25.9, 36.0)), (0, 1));
        assert_eq!(m.cell_at(at, Vec2::new(9.9, 3.0)), (-1, -2));
        for v in [f32::INFINITY, f32::NEG_INFINITY, f32::NAN, f32::MAX] {
            let (c, r) = m.cell_at(at, Vec2::new(v, v));
            assert!(c.abs() <= CHUNK_REACH * CHUNK + 1 && r == c);
        }
    }

    #[test]
    fn a_layer_follows_the_camera_in_part_and_scrolls_by_itself() {
        let mut p = Parallax2D {
            factor: Vec2::new(0.25, 1.0),
            repeat: Vec2::new(64.0, 0.0),
            scroll: Vec2::new(-30.0, 10.0),
            scrolled: Vec2::ZERO,
        };
        let home = Vec2::new(160.0, 112.0);
        assert_eq!(p.offset(home, home, 0.0), Vec2::ZERO);
        // The camera moves 100 units: the layer goes with it for 75, so it moves 25 on the screen.
        assert_eq!(
            p.offset(Vec2::new(260.0, 130.0), home, 0.0),
            Vec2::new(75.0, 0.0)
        );
        for _ in 0..60 {
            p.advance(0.5);
        }
        // 60 steps of 15 units to the left, within a repeat of 64: -900 is 60 past -960.
        assert_eq!(p.scrolled, Vec2::new(60.0, 300.0));
        // Half a step behind.
        assert_eq!(p.offset(home, home, 0.25), Vec2::new(67.5, 297.5));
    }
}
