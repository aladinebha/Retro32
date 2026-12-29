//! Project file loading: JSON text to validated definitions.
//!
//! The JSON Schema in `protocol/project-schema/project.schema.json` is the
//! contract. This loader enforces the same rules at run time (types, ranges,
//! required and unknown properties) plus the semantic checks a schema cannot
//! express: unique IDs, existing references, parent cycles and component
//! dependencies. Errors carry a JSON-pointer path, like Ajv's `instancePath`.

use crate::bodies;
use crate::body::{Body3D, BodyShape};
use crate::cinematic::Cinematic;
use crate::components::*;
use crate::json::{self, Value};
use crate::look::{Fade, SceneLook};
use crate::math::{self, PI, Quat, Vec2, Vec3};
use crate::nav::{MAX_CORNERS, MAX_POLYGONS, MAX_VERTICES, NavMesh};
use crate::particles::Emitter;
use crate::progress::Progress;
use crate::sort;
use crate::sound::{SceneSound, SoundDef, SoundSource};
use crate::story::{DialoguePlayer, Story};
use crate::text::{Align, Font, MAX_CHARS, MAX_TEXT, Text2D};
use crate::tiles::{
    CHUNK_REACH, CHUNK_TILES, Chunk, EMPTY, MAX_CHUNKS, Parallax2D, Rect, Solids, Tilemap2D,
};
use crate::trail::Trail;
use crate::vars::{Declared, Vars};
use alloc::borrow::ToOwned;
use alloc::format;
use alloc::rc::Rc;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use retro32_frame_packet::rgba;

mod cinematics;
mod looks;
mod particles;
mod progress;
mod sounds;
mod story;
mod variables;

/// Largest project file accepted, in bytes.
/// Pixels of the picture of a game, as many as the renderer draws
/// (`MAX_PICTURE_PIXELS` in `protocol/src/frame-packet.ts`).
pub const MAX_PICTURE_PIXELS: u32 = 4096 * 2160;
/// The newest version of the project format that is read; the older ones are
/// read as well.
pub const SCHEMA_VERSION: i64 = 2;
pub const MAX_PROJECT_BYTES: usize = 16 * 1024 * 1024;
pub const MAX_SCENES: usize = 256;
pub const MAX_ENTITIES_PER_SCENE: usize = 10_000;
pub const MAX_ASSETS: usize = 4096;
/// Texts that scripts show.
pub const MAX_TEXTS: usize = 2000;
/// Palettes of one sheet, and colours that one changes.
pub const MAX_PALETTES: usize = 32;
pub const MAX_SWAPS: usize = 64;
pub const MAX_BUTTON_ACTIONS: usize = 32;
pub const MAX_CLIP_EVENTS: usize = 64;
pub const MAX_PREFABS: usize = 64;
/// Tracks of one keyframe clip, and how many entities the clips of one player
/// may move besides its own.
pub const MAX_TRACKS: usize = 1024;
/// Most bones that one mesh bends with; its corners name them with one byte.
pub const MAX_JOINTS: usize = 128;
pub const MAX_TARGETS: usize = 256;
/// Frames of one atlas.
pub const MAX_SHEET_FRAMES: usize = 4096;
/// Authored script properties: at most this many keys and bytes of canonical JSON.
pub const MAX_SCRIPT_PROPS: usize = 16;
pub const MAX_SCRIPT_PROPS_BYTES: usize = 2048;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoadError {
    pub path: String,
    pub message: String,
}

impl core::fmt::Display for LoadError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        if self.path.is_empty() {
            write!(f, "{}", self.message)
        } else {
            write!(f, "{}: {}", self.path, self.message)
        }
    }
}

type R<T> = Result<T, LoadError>;

fn fail<T>(path: &str, message: impl Into<String>) -> R<T> {
    Err(LoadError {
        path: path.to_owned(),
        message: message.into(),
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProjectKind {
    TwoD,
    ThreeD,
    Hybrid,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Simulation {
    pub fixed_step_hz: u32,
    pub seed: u32,
    pub max_steps_per_frame: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Render2D {
    pub width: u16,
    pub height: u16,
    /// [0, 0] = square pixels.
    pub aspect: [u16; 2],
    pub pixel_snap: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Style3D {
    pub internal_width: u16,
    pub internal_height: u16,
    pub vertex_snap: f32,
    pub affine: f32,
    pub color_bits: u8,
    /// 0 = none, 1 = Bayer 4x4.
    pub dither: u8,
    pub dither_strength: f32,
    pub lighting: bool,
    pub fog: bool,
}

impl Style3D {
    /// Values match `renderer/src/renderer-3d/presets.ts`.
    pub fn preset(name: &str) -> Option<Style3D> {
        let base = Style3D {
            internal_width: 320,
            internal_height: 240,
            vertex_snap: 1.0,
            affine: 1.0,
            color_bits: 5,
            dither: 1,
            dither_strength: 1.0,
            lighting: true,
            fog: true,
        };
        match name {
            "authentic-3d-retro" => Some(base),
            "clean-3d-retro" => Some(Style3D {
                vertex_snap: 0.0,
                affine: 0.0,
                dither_strength: 0.5,
                ..base
            }),
            "enhanced-3d-retro" => Some(Style3D {
                internal_width: 640,
                internal_height: 480,
                vertex_snap: 0.0,
                affine: 0.0,
                color_bits: 0,
                dither: 0,
                dither_strength: 0.0,
                ..base
            }),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActionDef {
    pub name: String,
    /// `move` and `look` are 2D axes; every other action is a button.
    pub axis: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AssetKind {
    Atlas,
    Texture,
    Mesh,
    /// A gameplay script. Hosts compile and run it; it has no renderer resource.
    Script,
    /// Something to hear: a file, or a recipe that hosts make a sound from.
    Sound,
    /// Sparks and smoke made with Effekseer. Hosts play it; scripts start it.
    Effect,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Grid {
    pub cell: [u16; 2],
    pub origin: [u16; 2],
    pub columns: u16,
    pub frames: u16,
}

impl Grid {
    /// Source rectangle (x, y, w, h) of frame `index`.
    pub fn frame_rect(&self, index: u32) -> [u16; 4] {
        let i = index.min(u32::from(self.frames.saturating_sub(1)));
        let cols = u32::from(self.columns.max(1));
        let x = u32::from(self.origin[0]) + (i % cols) * u32::from(self.cell[0]);
        let y = u32::from(self.origin[1]) + (i / cols) * u32::from(self.cell[1]);
        [
            u16::try_from(x).unwrap_or(u16::MAX),
            u16::try_from(y).unwrap_or(u16::MAX),
            self.cell[0],
            self.cell[1],
        ]
    }
}

/// How a picture is cut into frames.
#[derive(Clone, Debug, PartialEq)]
pub enum Cut {
    /// Cells of one size in rows and columns.
    Grid(Grid),
    /// Rectangles (x, y, w, h) cut by hand, one for each frame.
    Rects(Vec<[u16; 4]>),
}

/// The frames of an atlas and what belongs to them.
#[derive(Clone, Debug, PartialEq)]
pub struct Sheet {
    pub cut: Cut,
    /// The point of a frame that lands on the entity's position, for sprites
    /// that name none (without it, the project's default for the frame's size).
    pub pivot: Option<Vec2>,
    /// Frames with a pivot of their own, sorted by frame.
    pub frame_pivots: Vec<(u32, Vec2)>,
    /// Clips every animator on this sheet can play.
    pub clips: Rc<Vec<SpriteClip>>,
    /// Where the frames are solid when a tile map uses them.
    pub solids: Rc<Solids>,
    /// The characters its frames show, when it is a font.
    pub font: Option<Font>,
    /// Other colours for its picture, by name, sorted. What they change is the
    /// renderer's business: it holds the picture once more for each.
    pub palettes: Vec<String>,
    /// The picture in the first of them; the others follow. They are numbered
    /// behind all assets, in the order of the assets.
    pub first_palette: AssetHandle,
    /// Frames that move where they are tiles, sorted, each with its clip.
    pub moving: Vec<(u32, usize)>,
    /// Width and height that no frame exceeds.
    pub largest: [u16; 2],
    default_pivot: PivotMode,
}

impl Sheet {
    pub fn frames(&self) -> u32 {
        match &self.cut {
            Cut::Grid(g) => u32::from(g.frames),
            Cut::Rects(r) => u32::try_from(r.len()).unwrap_or(u32::MAX),
        }
    }

    /// Source rectangle (x, y, w, h) of a frame; past the end, of the last.
    pub fn frame_rect(&self, frame: u32) -> [u16; 4] {
        match &self.cut {
            Cut::Grid(g) => g.frame_rect(frame),
            Cut::Rects(r) => r
                .get(frame as usize)
                .or(r.last())
                .copied()
                .unwrap_or([0, 0, 1, 1]),
        }
    }

    /// The number of palette `name`, from 1.
    pub fn palette(&self, name: &str) -> Option<u16> {
        let i = self.palettes.binary_search_by(|p| p.as_str().cmp(name));
        i.ok().and_then(|i| u16::try_from(i + 1).ok())
    }

    /// The picture of this sheet, which is asset `atlas`, in a palette.
    pub fn picture(&self, atlas: AssetHandle, palette: u16) -> AssetHandle {
        if palette == 0 || usize::from(palette) > self.palettes.len() {
            atlas
        } else {
            self.first_palette + u32::from(palette) - 1
        }
    }

    /// What every frame that moves as a tile shows after `seconds`.
    pub fn moving_at(&self, seconds: f64) -> Vec<(u32, u32)> {
        let shown = |&(frame, clip): &(u32, usize)| {
            let clip = self.clips.get(clip)?;
            let step = math::floor64(seconds * f64::from(clip.fps)) as u64;
            let i = step % (clip.frames.len().max(1) as u64);
            Some((frame, *clip.frames.get(i as usize)?))
        };
        self.moving.iter().filter_map(shown).collect()
    }

    /// The pivot of a frame: its own, or the sheet's, or the project's default.
    pub fn pivot(&self, frame: u32) -> Vec2 {
        if let Ok(i) = self.frame_pivots.binary_search_by(|p| p.0.cmp(&frame)) {
            return self.frame_pivots[i].1;
        }
        if let Some(p) = self.pivot {
            return p;
        }
        let [_, _, w, h] = self.frame_rect(frame);
        let (w, h) = (f32::from(w), f32::from(h));
        match self.default_pivot {
            PivotMode::TopLeft => Vec2::ZERO,
            PivotMode::Center => Vec2::new(w * 0.5, h * 0.5),
            PivotMode::BottomCenter => Vec2::new(w * 0.5, h),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct AssetDef {
    pub id: String,
    pub kind: AssetKind,
    pub source: String,
    /// Atlases only.
    pub sheet: Option<Sheet>,
    /// Sounds only.
    pub sound: Option<SoundDef>,
    pub repeat: bool,
    /// Meshes that bend: the names of their bones, which are below the same
    /// figure. Empty for all others.
    pub joints: Vec<String>,
    /// Meshes only: the movements that every figure with this model can have.
    pub moves: Rc<Moves>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Environment {
    pub clear_color: u32,
    pub fog_color: u32,
    pub fog_near: f32,
    pub fog_far: f32,
    /// What is left of a 2D picture where no lamp shines; white is all of it.
    pub light: u32,
    pub wet: Wet,
    /// How much of the lamps' light the air itself shows, 0 to 1.
    pub haze: f32,
}

/// The ground of a 3D scene after rain.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wet {
    /// How high it lies, in metres.
    pub height: f32,
    /// How much it mirrors; 0 = it is dry.
    pub strength: f32,
    /// How much of it are puddles, in which the water is smooth.
    pub puddles: f32,
    /// How far what is mirrored is drawn out between them.
    pub streaks: f32,
    pub ripples: f32,
}

impl Default for Wet {
    fn default() -> Self {
        Wet {
            height: 0.0,
            strength: 0.0,
            puddles: 0.4,
            streaks: 0.5,
            ripples: 0.2,
        }
    }
}

impl Default for Environment {
    fn default() -> Self {
        Environment {
            clear_color: rgba(0, 0, 0, 255),
            fog_color: rgba(0, 0, 0, 255),
            fog_near: 10.0,
            fog_far: 40.0,
            light: rgba(255, 255, 255, 255),
            wet: Wet::default(),
            haze: 0.0,
        }
    }
}

/// How an AnimationPlayer's clip starts: at a fixed time or at a time drawn
/// from the world's seeded PRNG.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum StartTime {
    At(f32),
    Random,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ComponentDefs {
    pub transform2d: Option<Transform2D>,
    pub transform3d: Option<Transform3D>,
    pub tags: Vec<String>,
    pub sprite: Option<SpriteRenderer>,
    pub sprite_animator: Option<SpriteAnimator>,
    pub tilemap: Option<Tilemap2D>,
    pub text: Option<Text2D>,
    pub dialogue: Option<DialoguePlayer>,
    pub parallax: Option<Parallax2D>,
    pub camera2d: Option<Camera2D>,
    pub collider2d: Option<Collider2D>,
    pub controller2d: Option<CharacterController2D>,
    pub mesh: Option<MeshRenderer>,
    pub camera3d: Option<Camera3D>,
    pub light: Option<Light>,
    pub particles: Option<Emitter>,
    pub trail: Option<Trail>,
    pub body3d: Option<Body3D>,
    pub collider3d: Option<Collider3D>,
    pub controller3d: Option<CharacterController3D>,
    pub animation: Option<(AnimationPlayer, StartTime)>,
    pub bone: Option<Bone>,
    pub script: Option<ScriptRef>,
    pub sound: Option<SoundSource>,
}

/// A reusable entity template scripts can spawn by id.
#[derive(Clone, Debug, PartialEq)]
pub struct PrefabDef {
    pub id: String,
    pub name: String,
    pub components: ComponentDefs,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EntityDef {
    pub id: u32,
    pub name: String,
    pub parent: Option<u32>,
    pub components: ComponentDefs,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SceneDef {
    pub id: String,
    pub name: String,
    pub environment: Environment,
    pub look: SceneLook,
    /// How the game comes into this scene.
    pub fade: Fade,
    pub sound: SceneSound,
    /// Where somebody can walk, and how the pieces of it hang together.
    pub navigation: NavMesh,
    pub entities: Vec<EntityDef>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub kind: ProjectKind,
    pub simulation: Simulation,
    pub render2d: Option<Render2D>,
    pub render3d: Option<Style3D>,
    /// How scenes look, and how the game comes into them, that do not say
    /// anything else.
    pub look: SceneLook,
    pub fade: Fade,
    pub actions: Vec<ActionDef>,
    /// The mouse and fingers belong to the game: it reads the pointer, or an
    /// action is bound to it. Hosts then show no on-screen buttons.
    pub pointer: bool,
    /// The bits of the button actions that a press of the pointer holds down.
    pub pointer_buttons: u32,
    pub assets: Vec<AssetDef>,
    /// None in a project of version 1, which declares nothing.
    pub variables: Option<Rc<Declared>>,
    /// The acts, chapters, quests and endings.
    pub progress: Progress,
    pub story: Story,
    pub scenes: Vec<SceneDef>,
    pub prefabs: Vec<PrefabDef>,
    pub cinematics: Vec<Cinematic>,
    pub entry_scene: usize,
    /// The texts that scripts show, sorted by their names.
    texts: Vec<(String, String)>,
    /// `(asset id, handle)` sorted by id, for lookups by binary search.
    asset_index: Vec<(String, AssetHandle)>,
    /// Animation event names, sorted; a `Marker` is an index here.
    marker_names: Vec<String>,
}

impl Project {
    pub fn asset_handle(&self, id: &str) -> Option<AssetHandle> {
        self.asset_index
            .binary_search_by(|(k, _)| k.as_str().cmp(id))
            .ok()
            .map(|i| self.asset_index[i].1)
    }
    pub fn asset(&self, handle: AssetHandle) -> Option<&AssetDef> {
        (handle as usize)
            .checked_sub(1)
            .and_then(|i| self.assets.get(i))
    }
    /// Bit index of a button action, in declaration order.
    pub fn button_bit(&self, name: &str) -> Option<u32> {
        self.actions
            .iter()
            .filter(|a| !a.axis)
            .position(|a| a.name == name)
            .and_then(|i| u32::try_from(i).ok())
    }
    pub fn scene_index(&self, id: &str) -> Option<usize> {
        self.scenes.iter().position(|s| s.id == id)
    }
    pub fn prefab_index(&self, id: &str) -> Option<usize> {
        self.prefabs.iter().position(|p| p.id == id)
    }
    /// The variables as they are when the game begins.
    pub fn fresh_vars(&self) -> Vars {
        let vars = match &self.variables {
            Some(declared) => Vars::declared(declared.clone()),
            None => Vars::with_room_for(self.story.sets.clone()),
        };
        vars.with_states(self.progress.len())
    }
    /// The text that scripts know by this name.
    pub fn text(&self, name: &str) -> Option<&str> {
        self.texts
            .binary_search_by(|(k, _)| k.as_str().cmp(name))
            .ok()
            .map(|i| self.texts[i].1.as_str())
    }
    /// Name of an animation event.
    pub fn marker_name(&self, m: Marker) -> Option<&str> {
        self.marker_names.get(m.0 as usize).map(String::as_str)
    }
    /// The id of the dialogue that a place in the story belongs to.
    pub fn dialogue_at(&self, at: u32) -> &str {
        self.story.dialogue_at(at)
    }
    /// Whether a player that is not in the world yet has a clip `name`: one of
    /// its own, or one of its model.
    pub(crate) fn finds_clip(&self, player: &AnimationPlayer, name: &str) -> bool {
        let shared = self.asset(player.model).map(|a| &a.moves.clips[..]);
        find_clip(&player.clips, shared.unwrap_or(&[]), name).is_some()
    }
    pub fn cinematic_index(&self, id: &str) -> Option<usize> {
        self.cinematics.iter().position(|c| c.id == id)
    }
    /// The animation event called `name`, if any clip in the project has it.
    pub fn marker(&self, name: &str) -> Option<Marker> {
        self.marker_names
            .binary_search_by(|m| m.as_str().cmp(name))
            .ok()
            .and_then(|i| u32::try_from(i).ok())
            .map(Marker)
    }
}

/// Animation event names met while a project loads. Clips first get a
/// provisional marker per occurrence; `finish` sorts the names, merges
/// repeats and renumbers every clip, in O(n log n).
#[derive(Default)]
struct MarkerTable {
    seen: Vec<String>,
}

impl MarkerTable {
    fn intern(&mut self, name: &str) -> Marker {
        self.seen.push(name.to_string());
        Marker(u32::try_from(self.seen.len() - 1).unwrap_or(u32::MAX))
    }

    /// Sorted distinct names, and the final marker of each provisional one.
    fn finish(self) -> (Vec<String>, Vec<Marker>) {
        let seen = self.seen;
        let mut order: Vec<usize> = (0..seen.len()).collect();
        sort::sort_by(&mut order, |&a, &b| (&seen[a], a) < (&seen[b], b));
        let mut names: Vec<String> = Vec::new();
        let mut renumber = alloc::vec![Marker(0); seen.len()];
        for i in order {
            if names.last() != Some(&seen[i]) {
                names.push(seen[i].clone());
            }
            renumber[i] = Marker(u32::try_from(names.len() - 1).unwrap_or(u32::MAX));
        }
        (names, renumber)
    }
}

/// Replaces provisional markers in the story and in every clip of the
/// project, and then gives every sprite animator the clips of its sheet and
/// every figure the movements of its model. In this order each list of clips
/// still has one owner while it is changed.
fn finish_clips(project: &mut Project, renumber: &[Marker]) {
    let fix = |m: &mut Marker| {
        if let Some(&r) = renumber.get(m.0 as usize) {
            *m = r;
        }
    };
    project.story.events_mut().for_each(fix);
    let films = project.cinematics.iter_mut();
    films.flat_map(Cinematic::events_mut).for_each(fix);
    let fix_sprite = |clips: &mut Rc<Vec<SpriteClip>>| {
        for clip in Rc::make_mut(clips) {
            clip.events.iter_mut().for_each(|(_, m)| fix(m));
        }
    };
    let fix_moves = |clips: &mut Rc<Vec<AnimClip>>| {
        for clip in Rc::make_mut(clips) {
            clip.events.iter_mut().for_each(|(_, m)| fix(m));
        }
    };
    for asset in &mut project.assets {
        if let Some(sheet) = &mut asset.sheet {
            fix_sprite(&mut sheet.clips);
        }
        if !asset.moves.clips.is_empty() {
            fix_moves(&mut Rc::make_mut(&mut asset.moves).clips);
        }
    }
    let assets = &project.assets;
    let finish = |c: &mut ComponentDefs| {
        if let Some(a) = &mut c.sprite_animator {
            fix_sprite(&mut a.clips);
            let sheet = c
                .sprite
                .as_ref()
                .and_then(|s| assets.get((s.atlas as usize).wrapping_sub(1)))
                .and_then(|a| a.sheet.as_ref());
            if let Some(s) = sheet {
                a.sheet_clips = Rc::clone(&s.clips);
            }
        }
        if let Some((p, _)) = &mut c.animation {
            fix_moves(&mut p.clips);
            if let Some(a) = assets.get((p.model as usize).wrapping_sub(1)) {
                p.moves = Rc::clone(&a.moves);
            }
        }
        if let Some(s) = &mut c.sound {
            Rc::make_mut(&mut s.on).iter_mut().for_each(|(m, _)| fix(m));
        }
    };
    for scene in &mut project.scenes {
        for e in &mut scene.entities {
            finish(&mut e.components);
        }
    }
    for prefab in &mut project.prefabs {
        finish(&mut prefab.components);
    }
}

pub fn load(bytes: &[u8]) -> R<Project> {
    if bytes.len() > MAX_PROJECT_BYTES {
        return fail(
            "",
            format!("project file is larger than {MAX_PROJECT_BYTES} bytes"),
        );
    }
    let root = json::parse(bytes).map_err(|e| LoadError {
        path: String::new(),
        message: format!("invalid JSON at byte {}: {}", e.offset, e.message),
    })?;
    load_value(&root)
}

// -- Typed access helpers ----------------------------------------------------

struct Obj<'a> {
    path: String,
    entries: &'a [(String, Value)],
}

impl<'a> Obj<'a> {
    fn new(v: &'a Value, path: &str) -> R<Obj<'a>> {
        match v {
            Value::Object(entries) => Ok(Obj {
                path: path.to_owned(),
                entries,
            }),
            other => fail(path, format!("must be object, found {}", other.type_name())),
        }
    }
    fn allow(&self, keys: &[&str]) -> R<()> {
        for (k, _) in self.entries {
            if !keys.contains(&k.as_str()) {
                return fail(&self.path, format!("unknown property \"{k}\""));
            }
        }
        Ok(())
    }
    fn get(&self, key: &str) -> Option<&'a Value> {
        self.entries.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }
    fn req(&self, key: &str) -> R<&'a Value> {
        match self.get(key) {
            Some(v) => Ok(v),
            None => fail(&self.path, format!("must have required property '{key}'")),
        }
    }
    fn at(&self, key: &str) -> String {
        format!("{}/{}", self.path, key)
    }
}

fn number(v: &Value, path: &str) -> R<f64> {
    match v {
        Value::Number(n) => Ok(*n),
        other => fail(path, format!("must be number, found {}", other.type_name())),
    }
}

fn float(v: &Value, path: &str, lo: f32, hi: f32) -> R<f32> {
    let n = number(v, path)?;
    let f = n as f32;
    if !f.is_finite() {
        return fail(path, "must fit a 32-bit float");
    }
    if f < lo || f > hi {
        return fail(path, format!("must be between {lo} and {hi}"));
    }
    Ok(f)
}

fn int(v: &Value, path: &str, lo: i64, hi: i64) -> R<i64> {
    let n = number(v, path)?;
    if crate::math::floor64(n) != n {
        return fail(path, "must be integer");
    }
    if n < lo as f64 || n > hi as f64 {
        return fail(path, format!("must be between {lo} and {hi}"));
    }
    Ok(n as i64)
}

/// The draw layers (and the orders within a layer) that a sprite or a tile map
/// can be on. Something behind everything else has a layer below zero.
const LOWEST_LAYER: i64 = i16::MIN as i64;
const HIGHEST_LAYER: i64 = i16::MAX as i64;

fn whole<T: TryFrom<i64>>(v: &Value, path: &str, lo: i64, hi: i64) -> R<T> {
    let n = int(v, path, lo, hi)?;
    match T::try_from(n) {
        Ok(x) => Ok(x),
        Err(_) => fail(path, "out of range"),
    }
}

fn boolean(v: &Value, path: &str) -> R<bool> {
    match v {
        Value::Bool(b) => Ok(*b),
        other => fail(
            path,
            format!("must be boolean, found {}", other.type_name()),
        ),
    }
}

fn string<'a>(v: &'a Value, path: &str, max_len: usize) -> R<&'a str> {
    match v {
        Value::String(s) if !s.is_empty() && s.chars().count() <= max_len => Ok(s),
        Value::String(_) => fail(
            path,
            format!("must be a string of 1 to {max_len} characters"),
        ),
        other => fail(path, format!("must be string, found {}", other.type_name())),
    }
}

fn array<'a>(v: &'a Value, path: &str) -> R<&'a [Value]> {
    match v {
        Value::Array(a) => Ok(a),
        other => fail(path, format!("must be array, found {}", other.type_name())),
    }
}

fn ints<const N: usize>(v: &Value, path: &str, lo: i64, hi: i64) -> R<[i64; N]> {
    let a = array(v, path)?;
    if a.len() != N {
        return fail(path, format!("must have exactly {N} items"));
    }
    let mut out = [0; N];
    for (i, (slot, v)) in out.iter_mut().zip(a).enumerate() {
        *slot = int(v, &format!("{path}/{i}"), lo, hi)?;
    }
    Ok(out)
}

fn floats<const N: usize>(v: &Value, path: &str, lo: f32, hi: f32) -> R<[f32; N]> {
    let a = array(v, path)?;
    if a.len() != N {
        return fail(path, format!("must have exactly {N} items"));
    }
    let mut out = [0.0; N];
    for (i, item) in a.iter().enumerate() {
        out[i] = float(item, &format!("{path}/{i}"), lo, hi)?;
    }
    Ok(out)
}

/// Largest finite f32; every number the engine stores must fit.
const BIG: f32 = f32::MAX;

fn vec2(v: &Value, path: &str) -> R<Vec2> {
    let [x, y] = floats::<2>(v, path, -BIG, BIG)?;
    Ok(Vec2::new(x, y))
}

fn vec3(v: &Value, path: &str) -> R<Vec3> {
    let [x, y, z] = floats::<3>(v, path, -BIG, BIG)?;
    Ok(Vec3::new(x, y, z))
}

fn color(v: &Value, path: &str) -> R<u32> {
    let s = match v {
        Value::String(s) => s.as_str(),
        other => {
            return fail(
                path,
                format!("must be a colour string, found {}", other.type_name()),
            );
        }
    };
    let hex = s.strip_prefix('#').unwrap_or("");
    if (hex.len() != 6 && hex.len() != 8) || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return fail(path, "must be a colour like \"#rrggbb\" or \"#rrggbbaa\"");
    }
    let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0);
    let a = if hex.len() == 8 { byte(6) } else { 255 };
    Ok(rgba(byte(0), byte(2), byte(4), a))
}

fn id_pattern(s: &str, extra: &[u8]) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || extra.contains(c))
}

fn name_id<'a>(v: &'a Value, path: &str, extra: &[u8]) -> R<&'a str> {
    let s = string(v, path, 64)?;
    if !id_pattern(s, extra) {
        return fail(path, "must match pattern \"^[a-z0-9][a-z0-9_-]{0,63}$\"");
    }
    Ok(s)
}

// -- Project -----------------------------------------------------------------

fn load_value(root: &Value) -> R<Project> {
    let o = Obj::new(root, "")?;
    o.allow(&[
        "schemaVersion",
        "engineVersion",
        "id",
        "name",
        "kind",
        "settings",
        "variables",
        "progress",
        "assets",
        "story",
        "prefabs",
        "scenes",
        "cinematics",
        "entryScene",
        "texts",
        "language",
        "translations",
        "publish",
    ])?;
    // Which languages there are matters to whoever starts the game: the texts
    // of the one that is played are in their places already.
    if let Some(v) = o.get("language") {
        string(v, "/language", 32)?;
    }
    if let Some(v) = o.get("translations") {
        array(v, "/translations")?;
    }
    if let Some(v) = o.get("publish") {
        check_publish(v)?;
    }
    let version = int(
        o.req("schemaVersion")?,
        "/schemaVersion",
        i64::MIN,
        i64::MAX,
    )?;
    if version > SCHEMA_VERSION {
        return fail(
            "/schemaVersion",
            format!(
                "is {version}: the project was made by a newer version of retro32 than this one, which reads versions 1 to {SCHEMA_VERSION}"
            ),
        );
    }
    if version < 1 {
        return fail(
            "/schemaVersion",
            format!("must be 1 to {SCHEMA_VERSION}, found {version}"),
        );
    }
    // Version 1 declares nothing, and every variable that is used is there.
    let variables = match o.get("variables") {
        Some(_) if version == 1 => {
            return fail("/variables", "needs schemaVersion 2");
        }
        Some(v) => Some(Rc::new(variables::load(v)?)),
        None if version == 1 => None,
        None => Some(Rc::default()),
    };
    let engine_version = string(o.req("engineVersion")?, "/engineVersion", 64)?;
    if !is_semver(engine_version) {
        return fail(
            "/engineVersion",
            "must be a semantic version such as \"0.1.0\"",
        );
    }
    let id = string(o.req("id")?, "/id", 64)?;
    let id_ok = id.len() >= 3 && id_pattern(id, b"-");
    if !id_ok {
        return fail("/id", "must match pattern \"^[a-z0-9][a-z0-9-]{2,63}$\"");
    }
    let name = string(o.req("name")?, "/name", 128)?.to_string();
    let kind = match string(o.req("kind")?, "/kind", 16)? {
        "2d" => ProjectKind::TwoD,
        "3d" => ProjectKind::ThreeD,
        "hybrid" => ProjectKind::Hybrid,
        _ => return fail("/kind", "must be one of \"2d\", \"3d\", \"hybrid\""),
    };
    let settings = Obj::new(o.req("settings")?, "/settings")?;
    settings.allow(&[
        "simulation",
        "render2d",
        "render3d",
        "look",
        "fade",
        "input",
        "assetDefaults",
    ])?;
    let simulation = load_simulation(settings.req("simulation")?)?;
    let render2d = settings.get("render2d").map(load_render2d).transpose()?;
    let render3d = settings.get("render3d").map(load_render3d).transpose()?;
    match kind {
        ProjectKind::TwoD if render2d.is_none() => {
            return fail("/settings", "must have required property 'render2d'");
        }
        ProjectKind::ThreeD if render3d.is_none() => {
            return fail("/settings", "must have required property 'render3d'");
        }
        ProjectKind::Hybrid if render2d.is_none() => {
            return fail("/settings", "must have required property 'render2d'");
        }
        ProjectKind::Hybrid if render3d.is_none() => {
            return fail("/settings", "must have required property 'render3d'");
        }
        _ => {}
    }
    let plain = SceneLook::new(render3d);
    let look = match settings.get("look") {
        Some(v) => looks::load(v, "/settings/look", &plain)?,
        None => plain,
    };
    let fade = match settings.get("fade") {
        Some(v) => looks::load_fade(v, "/settings/fade")?,
        None => Fade::default(),
    };
    let (actions, pointer, pointer_buttons) = match settings.get("input") {
        Some(v) => load_input(v)?,
        None => (default_actions(), false, 0),
    };
    let pivot_mode = match settings.get("assetDefaults") {
        Some(v) => load_asset_defaults(v)?,
        None => PivotMode::BottomCenter,
    };
    let mut markers = MarkerTable::default();
    let assets = match o.get("assets") {
        Some(v) => load_assets(v, &mut markers, pivot_mode)?,
        None => Vec::new(),
    };
    let scenes_v = array(o.req("scenes")?, "/scenes")?;
    if scenes_v.is_empty() || scenes_v.len() > MAX_SCENES {
        return fail("/scenes", format!("must have 1 to {MAX_SCENES} scenes"));
    }
    let mut asset_index: Vec<(String, AssetHandle)> = assets
        .iter()
        .zip(1..)
        .map(|(a, h)| (a.id.clone(), h))
        .collect();
    sort::sort(&mut asset_index);
    let mut project = Project {
        id: id.to_string(),
        name,
        kind,
        simulation,
        render2d,
        render3d,
        look,
        fade,
        actions,
        pointer,
        pointer_buttons,
        assets,
        variables,
        progress: match o.get("progress") {
            Some(_) if version == 1 => return fail("/progress", "needs schemaVersion 2"),
            Some(v) => progress::names(v)?,
            None => Progress::default(),
        },
        story: Story::default(),
        scenes: Vec::new(),
        prefabs: Vec::new(),
        cinematics: Vec::new(),
        entry_scene: 0,
        texts: match o.get("texts") {
            Some(v) => load_texts(v)?,
            None => Vec::new(),
        },
        asset_index,
        marker_names: Vec::new(),
    };
    let film_ids = match o.get("cinematics") {
        Some(v) => cinematics::ids(v)?,
        None => Vec::new(),
    };
    if let Some(v) = o.get("story") {
        // Before the scenes, because players of dialogues are in them.
        let ids: Vec<&str> = scenes_v
            .iter()
            .map(|s| match s.get("id") {
                Some(Value::String(id)) => id.as_str(),
                _ => "",
            })
            .collect();
        project.story = story::load(&project, &ids, &film_ids, &mut markers, v)?;
    }
    for (i, s) in scenes_v.iter().enumerate() {
        let scene = load_scene(&project, &mut markers, s, &format!("/scenes/{i}"))?;
        if project.scenes.iter().any(|x| x.id == scene.id) {
            return fail(
                &format!("/scenes/{i}/id"),
                format!("scene id \"{}\" is duplicated", scene.id),
            );
        }
        project.scenes.push(scene);
    }
    if let Some(v) = o.get("prefabs") {
        project.prefabs = load_prefabs(&project, &mut markers, v)?;
    }
    if let Some(v) = o.get("cinematics") {
        project.cinematics = cinematics::load(&project, &mut markers, v)?;
    }
    if let Some(v) = o.get("progress") {
        project.progress.nodes = progress::load(&project, v)?;
    }
    let (names, renumber) = markers.finish();
    finish_clips(&mut project, &renumber);
    project.marker_names = names;
    let entry = string(o.req("entryScene")?, "/entryScene", 64)?;
    project.entry_scene = match project.scene_index(entry) {
        Some(i) => i,
        None => {
            return fail(
                "/entryScene",
                format!("entryScene \"{entry}\" does not exist"),
            );
        }
    };
    Ok(project)
}

fn load_texts(v: &Value) -> R<Vec<(String, String)>> {
    let Value::Object(members) = v else {
        return fail("/texts", "must be object");
    };
    if members.len() > MAX_TEXTS {
        return fail("/texts", format!("must have at most {MAX_TEXTS} texts"));
    }
    let mut texts = Vec::with_capacity(members.len());
    for (name, text) in members {
        let path = format!("/texts/{name}");
        if !id_pattern(name, b"_-") {
            return fail(&path, "must be a name of small letters, digits, - and _");
        }
        let text = string(text, &path, MAX_TEXT)?;
        texts.push((name.to_string(), text.to_string()));
    }
    sort::sort(&mut texts);
    Ok(texts)
}

/// What the project says about the game when it is given to others. A running
/// game knows nothing of it, so it is only checked.
fn check_publish(v: &Value) -> R<()> {
    let o = Obj::new(v, "/publish")?;
    o.allow(&["key", "by", "about", "cover", "next", "picture"])?;
    let key = string(o.req("key")?, "/publish/key", 32)?;
    if key.len() < 8
        || !key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    {
        return fail("/publish/key", "must match pattern \"^[a-z0-9]{8,32}$\"");
    }
    if let Some(by) = o.get("by") {
        string(by, "/publish/by", 80)?;
    }
    if let Some(about) = o.get("about") {
        string(about, "/publish/about", 300)?;
    }
    if let Some(cover) = o.get("cover") {
        let c = Obj::new(cover, "/publish/cover")?;
        c.allow(&["play", "step"])?;
        string(c.req("play")?, "/publish/cover/play", 128)?;
        int(c.req("step")?, "/publish/cover/step", 0, 1_000_000)?;
    }
    if let Some(picture) = o.get("picture")
        && !matches!(
            string(picture, "/publish/picture", 8)?,
            "low" | "light" | "full" | "top"
        )
    {
        return fail(
            "/publish/picture",
            "must be \"low\", \"light\", \"full\" or \"top\"",
        );
    }
    if let Some(next) = o.get("next")
        && !is_folder_beside(string(next, "/publish/next", 68)?)
    {
        return fail(
            "/publish/next",
            "must match pattern \"^\\.\\./[a-z0-9][a-z0-9_-]{0,63}/$\"",
        );
    }
    Ok(())
}

/// `../chapter-2/`: a folder beside the one of the game, and nothing else.
fn is_folder_beside(at: &str) -> bool {
    let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    at.strip_prefix("../")
        .and_then(|rest| rest.strip_suffix('/'))
        .is_some_and(|name| {
            name.len() <= 64
                && name.bytes().next().is_some_and(plain)
                && name.bytes().all(|b| plain(b) || b == b'-' || b == b'_')
        })
}

fn is_semver(s: &str) -> bool {
    let (core, pre) = match s.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (s, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        && pre.is_none_or(|p| {
            !p.is_empty()
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        })
}

fn load_simulation(v: &Value) -> R<Simulation> {
    let o = Obj::new(v, "/settings/simulation")?;
    o.allow(&["fixedStepHz", "seed", "maxStepsPerFrame"])?;
    Ok(Simulation {
        fixed_step_hz: whole(o.req("fixedStepHz")?, &o.at("fixedStepHz"), 1, 1000)?,
        seed: whole(o.req("seed")?, &o.at("seed"), 0, i64::from(u32::MAX))?,
        max_steps_per_frame: match o.get("maxStepsPerFrame") {
            Some(v) => whole(v, &o.at("maxStepsPerFrame"), 1, 32)?,
            None => 5,
        },
    })
}

/// The renderer refuses larger pictures, so a project that has one could be
/// opened but never seen.
fn picture(width: u16, height: u16, path: &str) -> R<()> {
    if u32::from(width) * u32::from(height) > MAX_PICTURE_PIXELS {
        return fail(
            path,
            format!("a picture has at most {MAX_PICTURE_PIXELS} pixels (4096 x 2160)"),
        );
    }
    Ok(())
}

fn load_render2d(v: &Value) -> R<Render2D> {
    let o = Obj::new(v, "/settings/render2d")?;
    o.allow(&[
        "virtualWidth",
        "virtualHeight",
        "displayAspect",
        "pixelSnap",
        "scaling",
        "safeAreaGuides",
    ])?;
    let aspect = match o.get("displayAspect") {
        None => [4, 3],
        Some(Value::String(s)) if s == "square" => [0, 0],
        Some(v) => {
            let a = array(v, &o.at("displayAspect"))?;
            if a.len() != 2 {
                return fail(&o.at("displayAspect"), "must be \"square\" or [num, den]");
            }
            [
                whole(&a[0], &o.at("displayAspect/0"), 1, 1000)?,
                whole(&a[1], &o.at("displayAspect/1"), 1, 1000)?,
            ]
        }
    };
    if let Some(v) = o.get("scaling") {
        match string(v, &o.at("scaling"), 16)? {
            "integer" | "fit" => {}
            _ => return fail(&o.at("scaling"), "must be one of \"integer\", \"fit\""),
        }
    }
    if let Some(v) = o.get("safeAreaGuides") {
        boolean(v, &o.at("safeAreaGuides"))?;
    }
    let width = whole(o.req("virtualWidth")?, &o.at("virtualWidth"), 16, 4096)?;
    let height = whole(o.req("virtualHeight")?, &o.at("virtualHeight"), 16, 4096)?;
    picture(width, height, "/settings/render2d")?;
    Ok(Render2D {
        width,
        height,
        aspect,
        pixel_snap: match o.get("pixelSnap") {
            Some(v) => boolean(v, &o.at("pixelSnap"))?,
            None => true,
        },
    })
}

fn preset_name(v: &Value, path: &str) -> R<Style3D> {
    let s = string(v, path, 32)?;
    match Style3D::preset(s) {
        Some(p) => Ok(p),
        None => fail(
            path,
            "must be one of \"authentic-3d-retro\", \"clean-3d-retro\", \"enhanced-3d-retro\"",
        ),
    }
}

fn load_render3d(v: &Value) -> R<Style3D> {
    let path = "/settings/render3d";
    if let Value::String(_) = v {
        return preset_name(v, path);
    }
    let o = Obj::new(v, path)?;
    o.allow(&[
        "preset",
        "internalWidth",
        "internalHeight",
        "vertexSnap",
        "affine",
        "colorBits",
        "dither",
        "ditherStrength",
        "textureFilter",
        "lighting",
        "fog",
        "antialias",
    ])?;
    let mut s = match o.get("preset") {
        Some(p) => preset_name(p, &o.at("preset"))?,
        None => Style3D::preset("authentic-3d-retro").unwrap_or(Style3D {
            internal_width: 320,
            internal_height: 240,
            vertex_snap: 0.0,
            affine: 0.0,
            color_bits: 0,
            dither: 0,
            dither_strength: 0.0,
            lighting: true,
            fog: false,
        }),
    };
    if let Some(v) = o.get("internalWidth") {
        s.internal_width = whole(v, &o.at("internalWidth"), 16, 4096)?;
    }
    if let Some(v) = o.get("internalHeight") {
        s.internal_height = whole(v, &o.at("internalHeight"), 16, 4096)?;
    }
    picture(s.internal_width, s.internal_height, path)?;
    if let Some(v) = o.get("vertexSnap") {
        s.vertex_snap = float(v, &o.at("vertexSnap"), 0.0, 16.0)?;
    }
    if let Some(v) = o.get("affine") {
        s.affine = float(v, &o.at("affine"), 0.0, 1.0)?;
    }
    if let Some(v) = o.get("colorBits") {
        s.color_bits = whole(v, &o.at("colorBits"), 0, 8)?;
    }
    if let Some(v) = o.get("dither") {
        s.dither = match string(v, &o.at("dither"), 16)? {
            "none" => 0,
            "bayer4" => 1,
            _ => return fail(&o.at("dither"), "must be one of \"none\", \"bayer4\""),
        };
    }
    if let Some(v) = o.get("ditherStrength") {
        s.dither_strength = float(v, &o.at("ditherStrength"), 0.0, 4.0)?;
    }
    if let Some(v) = o.get("textureFilter")
        && string(v, &o.at("textureFilter"), 16)? != "nearest"
    {
        return fail(&o.at("textureFilter"), "must be \"nearest\"");
    }
    if let Some(v) = o.get("lighting") {
        s.lighting = match string(v, &o.at("lighting"), 16)? {
            "vertex" => true,
            "unlit" => false,
            _ => return fail(&o.at("lighting"), "must be one of \"vertex\", \"unlit\""),
        };
    }
    if let Some(v) = o.get("fog") {
        s.fog = boolean(v, &o.at("fog"))?;
    }
    if let Some(v) = o.get("antialias")
        && boolean(v, &o.at("antialias"))?
    {
        return fail(&o.at("antialias"), "must be false");
    }
    Ok(s)
}

fn default_actions() -> Vec<ActionDef> {
    [
        "move", "look", "jump", "attack", "interact", "confirm", "cancel", "pause",
    ]
    .iter()
    .map(|n| ActionDef {
        name: (*n).to_string(),
        axis: *n == "move" || *n == "look",
    })
    .collect()
}

/// The buttons of a mouse that an action may name.
const MOUSE_BUTTONS: [&str; 7] = [
    "Left",
    "Middle",
    "Right",
    "Back",
    "Forward",
    "WheelUp",
    "WheelDown",
];

fn mouse_buttons(v: &Value, path: &str) -> R<()> {
    let a = array(v, path)?;
    for (i, m) in a.iter().enumerate() {
        let at = format!("{path}/{i}");
        let name = string(m, &at, 16)?;
        if !MOUSE_BUTTONS.contains(&name) {
            return fail(
                &at,
                format!("must be one of \"{}\"", MOUSE_BUTTONS.join("\", \"")),
            );
        }
        if a[..i].contains(m) {
            return fail(path, format!("\"{name}\" is there twice"));
        }
    }
    Ok(())
}

fn key_list(v: &Value, path: &str) -> R<usize> {
    let a = array(v, path)?;
    for (i, k) in a.iter().enumerate() {
        match k {
            Value::String(s) if s.chars().count() <= 32 => {}
            Value::String(_) => {
                return fail(
                    &format!("{path}/{i}"),
                    "must NOT have more than 32 characters",
                );
            }
            other => {
                return fail(
                    &format!("{path}/{i}"),
                    format!("must be string, found {}", other.type_name()),
                );
            }
        }
    }
    let mut keys: Vec<&str> = a
        .iter()
        .filter_map(|k| match k {
            Value::String(s) => Some(s.as_str()),
            _ => None,
        })
        .collect();
    if has_duplicates(&mut keys) {
        return fail(path, "must NOT have duplicate items");
    }
    Ok(a.len())
}

/// True if any string occurs twice. Sorts `items`: O(n log n), so long
/// hostile lists stay cheap.
fn has_duplicates(items: &mut [&str]) -> bool {
    sort::sort(items);
    items.windows(2).any(|w| w[0] == w[1])
}

/// The actions, whether the game uses the mouse and fingers, and the bits of
/// the buttons that they press.
fn load_input(v: &Value) -> R<(Vec<ActionDef>, bool, u32)> {
    let o = Obj::new(v, "/settings/input")?;
    o.allow(&["actions", "pointer"])?;
    let pointer = opt_bool(&o, "pointer", false)?;
    let Some(actions) = o.get("actions") else {
        return Ok((default_actions(), pointer, 0));
    };
    let mut buttons = 0u32;
    let mut bit = 1u32;
    let a = Obj::new(actions, "/settings/input/actions")?;
    let mut out = Vec::new();
    for (name, def) in a.entries {
        let path = a.at(name);
        let b = name.as_bytes();
        let name_ok = !b.is_empty()
            && b.len() <= 32
            && b[0].is_ascii_lowercase()
            && b.iter().all(|c| c.is_ascii_alphanumeric());
        if !name_ok {
            return fail(
                &path,
                "action names must match \"^[a-z][a-zA-Z0-9]{0,31}$\"",
            );
        }
        let axis = name == "move" || name == "look";
        let d = Obj::new(def, &path)?;
        if axis {
            d.allow(&["keys", "axis", "gamepad", "mouse"])?;
            if opt_bool(&d, "mouse", false)? && name == "move" {
                return fail(&d.at("mouse"), "only \"look\" can be done with the mouse");
            }
            if let Some(k) = d.get("keys") {
                key_list(k, &d.at("keys"))?;
            }
            if let Some(ax) = d.get("axis") {
                let ax = Obj::new(ax, &d.at("axis"))?;
                ax.allow(&["left", "right", "up", "down"])?;
                for dir in ["left", "right", "up", "down"] {
                    if let Some(k) = ax.get(dir) {
                        key_list(k, &ax.at(dir))?;
                    }
                }
            }
        } else {
            d.allow(&["keys", "gamepad", "pointer", "mouse"])?;
            if let Some(m) = d.get("mouse") {
                mouse_buttons(m, &d.at("mouse"))?;
            }
            if opt_bool(&d, "pointer", false)? {
                buttons |= bit;
            }
            // More actions than bits are refused below.
            bit = bit.wrapping_shl(1);
            if let Some(k) = d.get("keys") {
                key_list(k, &d.at("keys"))?;
            }
        }
        if let Some(g) = d.get("gamepad") {
            key_list(g, &d.at("gamepad"))?;
        }
        out.push(ActionDef {
            name: name.clone(),
            axis,
        });
    }
    if out.iter().filter(|a| !a.axis).count() > MAX_BUTTON_ACTIONS {
        return fail(
            "/settings/input/actions",
            format!("at most {MAX_BUTTON_ACTIONS} button actions"),
        );
    }
    Ok((out, pointer || buttons != 0, buttons))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PivotMode {
    TopLeft,
    Center,
    BottomCenter,
}

fn load_asset_defaults(v: &Value) -> R<PivotMode> {
    let o = Obj::new(v, "/settings/assetDefaults")?;
    o.allow(&[
        "textureFilter",
        "maxTextureSize",
        "spritePivot",
        "spriteGridCell",
    ])?;
    if let Some(v) = o.get("textureFilter") {
        match string(v, &o.at("textureFilter"), 16)? {
            "nearest" | "linear" => {}
            _ => {
                return fail(
                    &o.at("textureFilter"),
                    "must be one of \"nearest\", \"linear\"",
                );
            }
        }
    }
    if let Some(v) = o.get("maxTextureSize") {
        int(v, &o.at("maxTextureSize"), 16, 4096)?;
    }
    if let Some(v) = o.get("spriteGridCell") {
        let a = array(v, &o.at("spriteGridCell"))?;
        if a.len() != 2 {
            return fail(&o.at("spriteGridCell"), "must have exactly 2 items");
        }
        for (i, c) in a.iter().enumerate() {
            int(c, &format!("{}/{i}", o.at("spriteGridCell")), 1, 1024)?;
        }
    }
    Ok(match o.get("spritePivot") {
        None => PivotMode::BottomCenter,
        Some(v) => match string(v, &o.at("spritePivot"), 16)? {
            "top-left" => PivotMode::TopLeft,
            "center" => PivotMode::Center,
            "bottom-center" => PivotMode::BottomCenter,
            _ => {
                return fail(
                    &o.at("spritePivot"),
                    "must be one of \"top-left\", \"center\", \"bottom-center\"",
                );
            }
        },
    })
}

fn load_assets(v: &Value, markers: &mut MarkerTable, pivot: PivotMode) -> R<Vec<AssetDef>> {
    let a = array(v, "/assets")?;
    if a.len() > MAX_ASSETS {
        return fail("/assets", format!("at most {MAX_ASSETS} assets"));
    }
    let mut out: Vec<AssetDef> = Vec::new();
    let mut pictures = Vec::new();
    let mut details = Vec::new();
    for (i, item) in a.iter().enumerate() {
        let path = format!("/assets/{i}");
        let o = Obj::new(item, &path)?;
        o.allow(&[
            "id",
            "kind",
            "source",
            "grid",
            "rects",
            "pivot",
            "bounds",
            "frameData",
            "clips",
            "font",
            "palettes",
            "repeat",
            "detail",
            "shape",
            "joints",
            "moves",
            "imported",
            "seconds",
            "group",
            "volume",
            "loop",
            "loopFrom",
            "vary",
            "tone",
            "tune",
            "effect",
        ])?;
        let id = name_id(o.req("id")?, &o.at("id"), b"_-")?.to_string();
        if out.iter().any(|x| x.id == id) {
            return fail(&o.at("id"), format!("asset id \"{id}\" is duplicated"));
        }
        let kind = match string(o.req("kind")?, &o.at("kind"), 16)? {
            "atlas" => AssetKind::Atlas,
            "texture" => AssetKind::Texture,
            "mesh" => AssetKind::Mesh,
            "script" => AssetKind::Script,
            "sound" => AssetKind::Sound,
            "effect" => AssetKind::Effect,
            _ => {
                return fail(
                    &o.at("kind"),
                    "must be one of \"atlas\", \"texture\", \"mesh\", \"script\", \"sound\", \"effect\"",
                );
            }
        };
        let source = string(o.req("source")?, &o.at("source"), 128)?;
        if kind == AssetKind::Script {
            if !file_source_ok(source, "scripts/", ".ts") {
                return fail(
                    &o.at("source"),
                    "must be a script path such as \"scripts/player.ts\" (lowercase letters, digits, - and _, ending in .ts)",
                );
            }
        } else if kind == AssetKind::Sound {
            sounds::source_ok(source, &o.at("source"))?;
        } else if kind == AssetKind::Effect {
            if source != "builtin:effect" {
                return fail(
                    &o.at("source"),
                    "must be \"builtin:effect\"; the effect itself is in effect",
                );
            }
        } else {
            let builtin_ok = source
                .strip_prefix("builtin:")
                .is_some_and(|n| id_pattern(n, b"-"));
            let picture = kind != AssetKind::Mesh;
            let ending = if picture { ".png" } else { ".glb" };
            if !builtin_ok && !file_source_ok(source, "assets/", ending) {
                return fail(
                    &o.at("source"),
                    if picture {
                        "must be a picture of the project such as \"assets/hero.png\" (lowercase letters, digits, - and _), or a built-in one such as \"builtin:hero\""
                    } else {
                        "must be a model of the project such as \"assets/hero.glb\" (lowercase letters, digits, - and _), or a built-in mesh such as \"builtin:cube\""
                    },
                );
            }
        }
        let sheet = if kind == AssetKind::Atlas {
            Some(load_sheet(&o, markers, pivot)?)
        } else {
            for key in [
                "grid",
                "rects",
                "pivot",
                "bounds",
                "frameData",
                "clips",
                "font",
                "palettes",
            ] {
                if o.get(key).is_some() {
                    return fail(&o.at(key), format!("only atlases have {key}"));
                }
            }
            None
        };
        let repeat = match o.get("repeat") {
            Some(r) => {
                if kind != AssetKind::Texture {
                    return fail(&o.at("repeat"), "only textures repeat");
                }
                boolean(r, &o.at("repeat"))?
            }
            None => kind == AssetKind::Texture,
        };
        if let Some(v) = o.get("detail") {
            let path = o.at("detail");
            if kind != AssetKind::Texture {
                return fail(&path, "only textures have a detail");
            }
            let (at, over) = check_detail(v, &path)?;
            if over == id {
                return fail(&at, "must be another texture");
            }
            details.push((at, over));
        }
        if let Some(v) = o.get("shape") {
            if kind != AssetKind::Mesh {
                return fail(&o.at("shape"), "only meshes have a shape");
            }
            if !source.starts_with("builtin:") {
                return fail(&o.at("shape"), "only built-in meshes have a shape");
            }
            check_shape(v, &o.at("shape"))?;
        }
        if let Some(v) = o.get("imported") {
            if !matches!(kind, AssetKind::Mesh | AssetKind::Texture) {
                return fail(&o.at("imported"), "only meshes and textures are imported");
            }
            check_imported(v, &o.at("imported"))?;
        }
        let effect = o.get("effect");
        if effect.is_some() != (kind == AssetKind::Effect) {
            return fail(&o.at("effect"), "every effect has it, and nothing else");
        }
        if let Some(v) = effect {
            for (path, picture) in check_effect(v, &o.at("effect"))? {
                pictures.push((path, picture));
            }
        }
        let mut joints = Vec::new();
        if let Some(v) = o.get("joints") {
            let path = o.at("joints");
            if kind != AssetKind::Mesh || source.starts_with("builtin:") {
                return fail(&path, "only models of the project have joints");
            }
            let a = array(v, &path)?;
            if a.is_empty() || a.len() > MAX_JOINTS {
                return fail(&path, format!("must have 1 to {MAX_JOINTS} items"));
            }
            for (i, name) in a.iter().enumerate() {
                let at = format!("{path}/{i}");
                let name = string(name, &at, 128)?.to_string();
                if name.is_empty() || joints.contains(&name) {
                    return fail(&at, "must be the name of another bone");
                }
                joints.push(name);
            }
        }
        let moves = match o.get("moves") {
            None => Moves::default(),
            Some(v) => {
                if kind != AssetKind::Mesh {
                    return fail(&o.at("moves"), "only meshes have moves");
                }
                let (clips, targets) = load_moves(v, &o.at("moves"), &[], markers)?;
                check_moves(&clips, &[], &o.at("moves"))?;
                Moves {
                    clips: Rc::new(clips),
                    targets,
                }
            }
        };
        let sound = if kind == AssetKind::Sound {
            Some(sounds::load(&o, source)?)
        } else {
            if let Some(key) = sounds::KEYS.iter().find(|k| o.get(k).is_some()) {
                return fail(&o.at(key), format!("only sounds have {key}"));
            }
            None
        };
        out.push(AssetDef {
            id,
            kind,
            source: source.to_string(),
            sheet,
            sound,
            repeat,
            joints,
            moves: Rc::new(moves),
        });
    }
    for (path, id) in pictures {
        let known = out.iter().any(|a| a.id == id && a.kind == AssetKind::Atlas);
        if !known {
            return fail(&path, format!("\"{id}\" is not an atlas of the project"));
        }
    }
    for (path, id) in details {
        let known = out
            .iter()
            .any(|a| a.id == id && a.kind == AssetKind::Texture);
        if !known {
            return fail(&path, format!("\"{id}\" is not a texture of the project"));
        }
    }
    let mut next = out.len() as AssetHandle + 1;
    for sheet in out.iter_mut().filter_map(|a| a.sheet.as_mut()) {
        sheet.first_palette = next;
        next += sheet.palettes.len() as AssetHandle;
    }
    Ok(out)
}

/// Checks where an asset came from, which only tools ask about.
fn check_imported(v: &Value, path: &str) -> R<()> {
    let o = Obj::new(v, path)?;
    o.allow(&["file", "size", "turn", "travel", "hash"])?;
    if string(o.req("file")?, &o.at("file"), 128)?.is_empty() {
        return fail(&o.at("file"), "must be a string of 1 to 128 characters");
    }
    if let Some(v) = o.get("size") {
        float(v, &o.at("size"), 1.0e-6, 1.0e6)?;
    }
    for key in ["turn", "travel"] {
        opt_bool(&o, key, false)?;
    }
    check_mark(&o, "hash")
}

/// Checks what is laid over a texture where somebody comes close to it, which
/// only hosts draw, and gives where it names which texture.
fn check_detail(v: &Value, path: &str) -> R<(String, String)> {
    let o = Obj::new(v, path)?;
    o.allow(&["texture", "size", "strength"])?;
    let at = o.at("texture");
    let texture = string(o.req("texture")?, &at, 64)?.to_string();
    float(o.req("size")?, &o.at("size"), 0.01, 1.0e3)?;
    opt_float(&o, "strength", 1.0, 0.0, 1.0)?;
    Ok((at, texture))
}

/// Checks an effect, which only hosts read, and gives where it names which
/// picture.
fn check_effect(v: &Value, path: &str) -> R<Vec<(String, String)>> {
    let o = Obj::new(v, path)?;
    o.allow(&["file", "pictures"])?;
    let file = string(o.req("file")?, &o.at("file"), 1_400_000)?;
    let text = file.trim_end_matches('=');
    let digit = |c: u8| c.is_ascii_alphanumeric() || c == b'+' || c == b'/';
    if !file.starts_with("U0tGR") || file.len() - text.len() > 2 || !text.bytes().all(digit) {
        return fail(
            &o.at("file"),
            "must be a file of Effekseer (.efk) in base64",
        );
    }
    let mut out = Vec::new();
    if let Some(v) = o.get("pictures") {
        let o = Obj::new(v, &o.at("pictures"))?;
        for (name, v) in o.entries {
            let path = o.at(name);
            out.push((path.clone(), string(v, &path, 64)?.to_string()));
        }
    }
    Ok(out)
}

/// Eight digits by which tools see whether something was changed.
fn check_mark(o: &Obj, key: &str) -> R<()> {
    let Some(v) = o.get(key) else { return Ok(()) };
    let mark = string(v, &o.at(key), 8)?.as_bytes();
    let digit = |c: &u8| c.is_ascii_digit() || (b'a'..=b'f').contains(c);
    if mark.len() != 8 || !mark.iter().all(digit) {
        return fail(&o.at(key), "must match pattern \"^[0-9a-f]{8}$\"");
    }
    Ok(())
}

/// Checks how a mesh is shaped. The core draws a mesh by its number and does
/// not need to know what it looks like, so nothing of it is kept.
fn check_shape(v: &Value, path: &str) -> R<()> {
    let o = Obj::new(v, path)?;
    o.allow(&["size", "segments", "taper", "smooth", "colors"])?;
    if let Some(v) = o.get("size") {
        floats::<3>(v, &o.at("size"), 0.01, 100.0)?;
    }
    if let Some(v) = o.get("segments") {
        int(v, &o.at("segments"), 3, 32)?;
    }
    if let Some(v) = o.get("taper") {
        floats::<2>(v, &o.at("taper"), 0.0, 4.0)?;
    }
    if let Some(v) = o.get("smooth") {
        boolean(v, &o.at("smooth"))?;
    }
    if let Some(v) = o.get("colors") {
        let path = o.at("colors");
        let a = array(v, &path)?;
        if a.is_empty() || a.len() > 2 {
            return fail(&path, "must have 1 or 2 items");
        }
        for (i, c) in a.iter().enumerate() {
            color(c, &format!("{path}/{i}"))?;
        }
    }
    Ok(())
}

/// The frames of an atlas: cut by a grid or by hand, with pivots, bounds and
/// clips. Bounds say where a frame is solid when a tile map uses it, and tools
/// make colliders from them.
fn load_sheet(o: &Obj, markers: &mut MarkerTable, default_pivot: PivotMode) -> R<Sheet> {
    let cut = match (o.get("grid"), o.get("rects")) {
        (Some(g), None) => Cut::Grid(load_grid(g, &o.at("grid"))?),
        (None, Some(r)) => Cut::Rects(load_rects(r, &o.at("rects"))?),
        (None, None) => return fail(&o.path, "must have required property 'grid' or 'rects'"),
        (Some(_), Some(_)) => return fail(&o.path, "must NOT have both grid and rects"),
    };
    let largest = match &cut {
        Cut::Grid(g) => g.cell,
        Cut::Rects(r) => r
            .iter()
            .fold([1, 1], |m, r| [r[2].max(m[0]), r[3].max(m[1])]),
    };
    let mut sheet = Sheet {
        cut,
        pivot: match o.get("pivot") {
            Some(v) => Some(vec2(v, &o.at("pivot"))?),
            None => None,
        },
        frame_pivots: Vec::new(),
        clips: Rc::new(Vec::new()),
        solids: Rc::new(Solids::default()),
        font: None,
        palettes: Vec::new(),
        first_palette: 0,
        moving: Vec::new(),
        largest,
        default_pivot,
    };
    let mut solids = Solids {
        all: match o.get("bounds") {
            Some(v) => solid_part(load_bounds(v, &o.at("bounds"))?, largest),
            None => None,
        },
        frames: Vec::new(),
    };
    let frames = sheet.frames();
    let mut moving: Vec<(u32, &str, String)> = Vec::new();
    if let Some(v) = o.get("frameData") {
        let path = o.at("frameData");
        let a = array(v, &path)?;
        if a.is_empty() || a.len() > MAX_SHEET_FRAMES {
            return fail(&path, format!("must have 1 to {MAX_SHEET_FRAMES} items"));
        }
        let mut seen: Vec<u32> = Vec::with_capacity(a.len());
        for (i, item) in a.iter().enumerate() {
            let f = Obj::new(item, &format!("{path}/{i}"))?;
            f.allow(&["frame", "pivot", "bounds", "clip"])?;
            let frame: u32 = whole(
                f.req("frame")?,
                &f.at("frame"),
                0,
                i64::from(frames.saturating_sub(1)),
            )?;
            if seen.last().is_some_and(|last| *last >= frame) {
                return fail(&f.at("frame"), "frames must increase");
            }
            seen.push(frame);
            if let Some(v) = f.get("pivot") {
                sheet.frame_pivots.push((frame, vec2(v, &f.at("pivot"))?));
            }
            if let Some(v) = f.get("bounds") {
                let b = load_bounds(v, &f.at("bounds"))?;
                let [_, _, w, h] = sheet.frame_rect(frame);
                solids.frames.push((frame, solid_part(b, [w, h])));
            }
            if let Some(v) = f.get("clip") {
                moving.push((frame, string(v, &f.at("clip"), 64)?, f.at("clip")));
            }
        }
    }
    sheet.solids = Rc::new(solids);
    if let Some(v) = o.get("clips") {
        let clips = load_sprite_clips(v, &o.at("clips"), frames, markers)?;
        check_next(&clips, &[], &o.at("clips"))?;
        sheet.clips = Rc::new(clips);
    }
    for (frame, name, path) in moving {
        let Some(clip) = sheet.clips.iter().position(|c| c.name == name) else {
            return fail(&path, format!("clip \"{name}\" does not exist"));
        };
        sheet.moving.push((frame, clip));
    }
    if let Some(v) = o.get("palettes") {
        sheet.palettes = load_palettes(v, &o.at("palettes"))?;
    }
    if let Some(v) = o.get("font") {
        sheet.font = Some(load_font(v, &o.at("font"), &sheet)?);
    }
    Ok(sheet)
}

/// The names of the palettes of a sheet, sorted. The colours are checked, and
/// left to the renderer.
fn load_palettes(v: &Value, path: &str) -> R<Vec<String>> {
    let o = Obj::new(v, path)?;
    if o.entries.is_empty() || o.entries.len() > MAX_PALETTES {
        return fail(path, format!("must have 1 to {MAX_PALETTES} palettes"));
    }
    let mut names = Vec::with_capacity(o.entries.len());
    for (name, swaps) in o.entries {
        let at = o.at(name);
        if !id_pattern(name, b"_-") {
            return fail(
                &at,
                "palette names must match \"^[a-z0-9][a-z0-9_-]{0,63}$\"",
            );
        }
        let swaps = Obj::new(swaps, &at)?;
        if swaps.entries.is_empty() || swaps.entries.len() > MAX_SWAPS {
            return fail(&at, format!("must have 1 to {MAX_SWAPS} colors"));
        }
        for (from, to) in swaps.entries {
            let at = swaps.at(from);
            if !plain_color(from) || !plain_color(string(to, &at, 7)?) {
                return fail(
                    &at,
                    "must be two colors such as \"#c04020\": the one in the picture, and the one in its place",
                );
            }
        }
        names.push(name.clone());
    }
    sort::sort(&mut names);
    Ok(names)
}

/// `#rrggbb` with small letters.
fn plain_color(s: &str) -> bool {
    let digit = |c: &u8| c.is_ascii_digit() || (b'a'..=b'f').contains(c);
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(digit)
}

/// The palette that a sprite or a map wears: 0 when it names none.
fn worn(o: &Obj, sheet: &Sheet) -> R<u16> {
    let Some(v) = o.get("palette") else {
        return Ok(0);
    };
    let name = string(v, &o.at("palette"), 64)?;
    match sheet.palette(name) {
        Some(n) => Ok(n),
        None => fail(
            &o.at("palette"),
            format!("palette \"{name}\" does not exist"),
        ),
    }
}

/// Which characters the frames of a sheet show: frame `i` the `i`-th one.
fn load_font(v: &Value, path: &str, sheet: &Sheet) -> R<Font> {
    let o = Obj::new(v, path)?;
    o.allow(&["chars", "widths", "spacing", "lineHeight", "shadow"])?;
    let chars = string(o.req("chars")?, &o.at("chars"), MAX_CHARS)?;
    let count = chars.chars().count();
    if count > sheet.frames() as usize {
        return fail(
            &o.at("chars"),
            format!(
                "names {count} characters, but the sheet has frames for {}",
                sheet.frames()
            ),
        );
    }
    let mut widths: Vec<u16> = (0..count as u32).map(|f| sheet.frame_rect(f)[2]).collect();
    if let Some(v) = o.get("widths") {
        let path = o.at("widths");
        let a = array(v, &path)?;
        if a.len() != count {
            return fail(
                &path,
                format!("must have {count} items, one for each character"),
            );
        }
        for (i, (w, v)) in widths.iter_mut().zip(a).enumerate() {
            *w = whole(v, &format!("{path}/{i}"), 0, 1024)?;
        }
    }
    let spacing = match o.get("spacing") {
        Some(v) => whole(v, &o.at("spacing"), -64, 64)?,
        None => 0,
    };
    let line = match o.get("lineHeight") {
        Some(v) => whole(v, &o.at("lineHeight"), 1, 1024)?,
        None => sheet.largest[1],
    };
    let shadow = match o.get("shadow") {
        Some(v) => whole(v, &o.at("shadow"), 1, 16)?,
        None => 1,
    };
    match Font::new(chars.chars().zip(widths), spacing, line) {
        Some(mut font) => {
            font.shadow = shadow;
            Ok(font)
        }
        None => fail(&o.at("chars"), "has a character twice"),
    }
}

/// `[x, y, width, height]` in the frame's pixels.
fn load_bounds(v: &Value, path: &str) -> R<[f32; 4]> {
    let b = floats::<4>(v, path, -BIG, BIG)?;
    if b[2] < 0.01 || b[3] < 0.01 {
        return fail(path, "width and height must be at least 0.01");
    }
    Ok(b)
}

/// What of `[x, y, width, height]` lies on a frame of this size, as minimum
/// and maximum; none when it lies outside.
fn solid_part([x, y, w, h]: [f32; 4], size: [u16; 2]) -> Option<Rect> {
    let r = [
        math::max(x, 0.0),
        math::max(y, 0.0),
        math::min(x + w, f32::from(size[0])),
        math::min(y + h, f32::from(size[1])),
    ];
    (r[0] < r[2] && r[1] < r[3]).then_some(r)
}

fn load_rects(v: &Value, path: &str) -> R<Vec<[u16; 4]>> {
    let a = array(v, path)?;
    if a.is_empty() || a.len() > MAX_SHEET_FRAMES {
        return fail(
            path,
            format!("must have 1 to {MAX_SHEET_FRAMES} rectangles"),
        );
    }
    let mut out = Vec::with_capacity(a.len());
    for (i, item) in a.iter().enumerate() {
        let p = format!("{path}/{i}");
        let r = array(item, &p)?;
        if r.len() != 4 {
            return fail(&p, "must have exactly 4 items");
        }
        let rect: [u16; 4] = [
            whole(&r[0], &format!("{p}/0"), 0, 4095)?,
            whole(&r[1], &format!("{p}/1"), 0, 4095)?,
            whole(&r[2], &format!("{p}/2"), 1, 1024)?,
            whole(&r[3], &format!("{p}/3"), 1, 1024)?,
        ];
        if u32::from(rect[0]) + u32::from(rect[2]) > 4096
            || u32::from(rect[1]) + u32::from(rect[3]) > 4096
        {
            return fail(&p, "rectangle extends beyond 4096x4096 pixels");
        }
        out.push(rect);
    }
    Ok(out)
}

/// `<folder>/<dir>/<name>.<ending>` with lowercase, digit, `-` and `_` segments.
fn file_source_ok(s: &str, folder: &str, ending: &str) -> bool {
    let Some(rest) = s.strip_prefix(folder).and_then(|r| r.strip_suffix(ending)) else {
        return false;
    };
    let mut segments = 0;
    for seg in rest.split('/') {
        segments += 1;
        let b = seg.as_bytes();
        let ok = !b.is_empty()
            && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
            && b.iter()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-' || *c == b'_');
        if !ok {
            return false;
        }
    }
    segments <= 6
}

fn load_grid(v: &Value, path: &str) -> R<Grid> {
    let o = Obj::new(v, path)?;
    o.allow(&["cell", "origin", "columns", "frames"])?;
    let cell = array(o.req("cell")?, &o.at("cell"))?;
    if cell.len() != 2 {
        return fail(&o.at("cell"), "must have exactly 2 items");
    }
    let origin = match o.get("origin") {
        Some(v) => {
            let a = array(v, &o.at("origin"))?;
            if a.len() != 2 {
                return fail(&o.at("origin"), "must have exactly 2 items");
            }
            [
                whole(&a[0], &o.at("origin/0"), 0, 4096)?,
                whole(&a[1], &o.at("origin/1"), 0, 4096)?,
            ]
        }
        None => [0, 0],
    };
    let g = Grid {
        cell: [
            whole(&cell[0], &o.at("cell/0"), 1, 1024)?,
            whole(&cell[1], &o.at("cell/1"), 1, 1024)?,
        ],
        origin,
        columns: whole(o.req("columns")?, &o.at("columns"), 1, 256)?,
        frames: whole(o.req("frames")?, &o.at("frames"), 1, 4096)?,
    };
    // The whole grid must fit the largest texture size the renderer accepts.
    let rows = u32::from(g.frames).div_ceil(u32::from(g.columns));
    let right = u32::from(g.origin[0]) + u32::from(g.columns.min(g.frames)) * u32::from(g.cell[0]);
    let bottom = u32::from(g.origin[1]) + rows * u32::from(g.cell[1]);
    if right > 4096 || bottom > 4096 {
        return fail(path, "grid extends beyond 4096x4096 pixels");
    }
    Ok(g)
}

// -- Scenes and entities -----------------------------------------------------

fn load_scene(p: &Project, markers: &mut MarkerTable, v: &Value, path: &str) -> R<SceneDef> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "id",
        "name",
        "environment",
        "look",
        "fade",
        "sound",
        "navigation",
        "entities",
    ])?;
    let id = name_id(o.req("id")?, &o.at("id"), b"_-")?.to_string();
    let name = string(o.req("name")?, &o.at("name"), 128)?.to_string();
    let environment = match o.get("environment") {
        Some(e) => load_environment(e, &o.at("environment"))?,
        None => Environment::default(),
    };
    let look = match o.get("look") {
        Some(v) => looks::load(v, &o.at("look"), &p.look)?,
        None => p.look.clone(),
    };
    let fade = match o.get("fade") {
        Some(v) => looks::load_fade(v, &o.at("fade"))?,
        None => p.fade,
    };
    let sound = match o.get("sound") {
        Some(s) => sounds::load_scene_sound(p, s, &o.at("sound"))?,
        None => SceneSound::default(),
    };
    let navigation = match o.get("navigation") {
        Some(v) => load_navigation(v, &o.at("navigation"))?,
        None => NavMesh::default(),
    };
    let ents = array(o.req("entities")?, &o.at("entities"))?;
    if ents.len() > MAX_ENTITIES_PER_SCENE {
        return fail(
            &o.at("entities"),
            format!("at most {MAX_ENTITIES_PER_SCENE} entities"),
        );
    }
    let mut entities: Vec<EntityDef> = Vec::with_capacity(ents.len());
    for (i, e) in ents.iter().enumerate() {
        let ep = format!("{}/entities/{i}", o.path);
        let eo = Obj::new(e, &ep)?;
        eo.allow(&["id", "name", "parent", "components"])?;
        let eid: u32 = whole(eo.req("id")?, &eo.at("id"), 1, i64::from(u32::MAX))?;
        let parent = match eo.get("parent") {
            Some(v) => Some(whole::<u32>(v, &eo.at("parent"), 1, i64::from(u32::MAX))?),
            None => None,
        };
        let components = load_components(p, markers, eo.req("components")?, &eo.at("components"))?;
        entities.push(EntityDef {
            id: eid,
            name: string(eo.req("name")?, &eo.at("name"), 128)?.to_string(),
            parent,
            components,
        });
    }
    check_scene(&format!("scene \"{id}\""), path, &entities)?;
    check_bodies(path, &entities)?;
    Ok(SceneDef {
        id,
        name,
        environment,
        look,
        fade,
        sound,
        navigation,
        entities,
    })
}

/// The surface that Recast has baked, and what it was baked for.
fn load_navigation(v: &Value, path: &str) -> R<NavMesh> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "radius", "height", "step", "area", "from", "vertices", "polygons",
    ])?;
    opt_float(&o, "radius", 0.35, 0.05, 10.0)?;
    opt_float(&o, "height", 1.8, 0.1, 100.0)?;
    opt_float(&o, "step", 0.35, 0.0, 10.0)?;
    if let Some(v) = o.get("area") {
        let [x0, z0, x1, z1] = floats::<4>(v, &o.at("area"), -1.0e5, 1.0e5)?;
        if x1 <= x0 || z1 <= z0 {
            return fail(
                &o.at("area"),
                "must be [x, z, x, z], the smaller corner first",
            );
        }
    }
    if let Some(v) = o.get("from") {
        string(v, &o.at("from"), 64)?;
    }
    let at = o.at("vertices");
    let flat = array(o.req("vertices")?, &at)?;
    if flat.len() % 3 != 0 || flat.len() > MAX_VERTICES * 3 {
        return fail(
            &at,
            format!("must hold three numbers for each of at most {MAX_VERTICES} corners"),
        );
    }
    let mut vertices = Vec::with_capacity(flat.len() / 3);
    for (i, p) in flat.chunks_exact(3).enumerate() {
        let n = |k: usize| float(&p[k], &format!("{at}/{}", i * 3 + k), -1.0e5, 1.0e5);
        vertices.push(Vec3::new(n(0)?, n(1)?, n(2)?));
    }
    let at = o.at("polygons");
    let list = array(o.req("polygons")?, &at)?;
    if list.len() > MAX_POLYGONS {
        return fail(&at, format!("at most {MAX_POLYGONS} pieces"));
    }
    let last = vertices.len() as i64 - 1;
    let mut polygons = Vec::with_capacity(list.len());
    for (i, p) in list.iter().enumerate() {
        let here = format!("{at}/{i}");
        let p = array(p, &here)?;
        if !(3..=MAX_CORNERS).contains(&p.len()) {
            return fail(&here, format!("must have 3 to {MAX_CORNERS} corners"));
        }
        let mut one = Vec::with_capacity(p.len());
        for (k, v) in p.iter().enumerate() {
            one.push(whole::<u16>(v, &format!("{here}/{k}"), 0, last)?);
        }
        polygons.push(one);
    }
    match NavMesh::new(vertices, polygons) {
        Some(m) => Ok(m),
        None => fail(path, "the pieces do not fit together"),
    }
}

/// Every mesh of a scene that bends must find its bones.
fn check_bodies(path: &str, ents: &[EntityDef]) -> R<()> {
    let joints = |i: usize| {
        ents[i]
            .components
            .mesh
            .as_ref()
            .map_or(&[][..], |m| &m.joints)
    };
    if (0..ents.len()).all(|i| joints(i).is_empty()) {
        return Ok(());
    }
    let mut index: Vec<(u32, usize)> = ents.iter().enumerate().map(|(i, e)| (e.id, i)).collect();
    sort::sort(&mut index);
    let parent = |i: usize| {
        let id = ents[i].parent?;
        let at = index.binary_search_by_key(&id, |x| x.0).ok()?;
        Some(index[at].1)
    };
    let mut below: Vec<(usize, u32, usize)> = Vec::new();
    let mut order: Vec<usize> = Vec::new();
    for &(id, i) in &index {
        match parent(i) {
            Some(p) => below.push((p, id, i)),
            None => order.push(i),
        }
    }
    sort::sort(&mut below);
    let mut at = 0;
    while let Some(&p) = order.get(at) {
        let first = below.partition_point(|b| b.0 < p);
        order.extend(below[first..].iter().take_while(|b| b.0 == p).map(|b| b.2));
        at += 1;
    }
    for (body, bones) in bodies::find(&order, parent, |i| &ents[i].name, joints) {
        if let Err(joint) = bones {
            return fail(
                &format!("{path}/entities/{body}/components/MeshRenderer/mesh"),
                format!(
                    "bends with the bone \"{}\", which is not below the same figure",
                    joints(body)[joint]
                ),
            );
        }
    }
    Ok(())
}

fn load_body(v: &Value, path: &str) -> R<Body3D> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "shape", "size", "radius", "height", "offset", "mass", "friction", "bounce", "asleep",
    ])?;
    let name = string(o.req("shape")?, &o.at("shape"), 16)?;
    let has = |key: &str| o.get(key).is_some();
    let measure = |key: &str| float(o.req(key)?, &o.at(key), 0.02, 100.0);
    let shape = match name {
        "box" if !has("radius") && !has("height") => {
            let [x, y, z] = floats::<3>(o.req("size")?, &o.at("size"), 0.02, 100.0)?;
            BodyShape::Box {
                half: Vec3::new(x * 0.5, y * 0.5, z * 0.5),
            }
        }
        "sphere" if !has("size") && !has("height") => BodyShape::Sphere {
            radius: measure("radius")?,
        },
        "cylinder" if !has("size") => BodyShape::Cylinder {
            half: measure("height")? * 0.5,
            radius: measure("radius")?,
        },
        "box" | "sphere" | "cylinder" => {
            return fail(
                path,
                "a box has a size, a sphere a radius, and a cylinder a radius and a height",
            );
        }
        _ => {
            return fail(
                &o.at("shape"),
                "must be one of \"box\", \"sphere\", \"cylinder\"",
            );
        }
    };
    Ok(Body3D {
        shape,
        offset: match o.get("offset") {
            Some(v) => vec3(v, &o.at("offset"))?,
            None => Vec3::ZERO,
        },
        mass: opt_float(&o, "mass", 5.0, 0.01, 1.0e4)?,
        friction: opt_float(&o, "friction", 0.6, 0.0, 4.0)?,
        bounce: opt_float(&o, "bounce", 0.1, 0.0, 1.0)?,
        asleep: opt_bool(&o, "asleep", true)?,
    })
}

fn load_trail(v: &Value, path: &str) -> R<Trail> {
    let o = Obj::new(v, path)?;
    o.allow(&["from", "to", "seconds", "color", "blend", "playing"])?;
    let place = |key: &str, default: Vec3| match o.get(key) {
        Some(v) => vec3(v, &o.at(key)),
        None => Ok(default),
    };
    Ok(Trail {
        from: place("from", Vec3::ZERO)?,
        to: place("to", Vec3::UP)?,
        seconds: opt_float(&o, "seconds", 0.25, 0.02, 2.0)?,
        color: tint_or_white(&o, "color")?,
        additive: match o.get("blend") {
            None => true,
            Some(v) => match string(v, &o.at("blend"), 16)? {
                "alpha" => false,
                "additive" => true,
                _ => return fail(&o.at("blend"), "must be one of \"alpha\", \"additive\""),
            },
        },
        playing: opt_bool(&o, "playing", true)?,
    })
}

fn load_environment(v: &Value, path: &str) -> R<Environment> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "clearColor",
        "fogColor",
        "fogNear",
        "fogFar",
        "light",
        "wet",
        "haze",
    ])?;
    let mut env = Environment {
        haze: opt_float(&o, "haze", 0.0, 0.0, 1.0)?,
        ..Environment::default()
    };
    if let Some(v) = o.get("wet") {
        let w = Obj::new(v, &o.at("wet"))?;
        w.allow(&["height", "strength", "puddles", "streaks", "ripples"])?;
        let dry = Wet::default();
        env.wet = Wet {
            height: opt_float(&w, "height", dry.height, -1.0e4, 1.0e4)?,
            strength: opt_float(&w, "strength", 0.6, 0.0, 1.0)?,
            puddles: opt_float(&w, "puddles", dry.puddles, 0.0, 1.0)?,
            streaks: opt_float(&w, "streaks", dry.streaks, 0.0, 1.0)?,
            ripples: opt_float(&w, "ripples", dry.ripples, 0.0, 1.0)?,
        };
    }
    if let Some(v) = o.get("clearColor") {
        env.clear_color = color(v, &o.at("clearColor"))?;
    }
    if let Some(v) = o.get("fogColor") {
        env.fog_color = color(v, &o.at("fogColor"))?;
    }
    if let Some(v) = o.get("light") {
        env.light = color(v, &o.at("light"))?;
    }
    if let Some(v) = o.get("fogNear") {
        env.fog_near = float(v, &o.at("fogNear"), 0.0, 1.0e5)?;
    }
    if let Some(v) = o.get("fogFar") {
        env.fog_far = float(v, &o.at("fogFar"), 0.0, 1.0e5)?;
    }
    if env.fog_far <= env.fog_near {
        return fail(path, "fogFar must be greater than fogNear");
    }
    Ok(env)
}

/// Marks the entities that lie on a parent cycle, in O(n log n): each walk
/// up the parent chain stops at an entity an earlier walk already visited.
fn parent_cycles(ents: &[EntityDef], slot: &dyn Fn(u32) -> Option<usize>) -> Vec<bool> {
    const UNSEEN: usize = usize::MAX;
    let mut walk_of = alloc::vec![UNSEEN; ents.len()];
    let mut on_cycle = alloc::vec![false; ents.len()];
    let mut path: Vec<usize> = Vec::new();
    for start in 0..ents.len() {
        if walk_of[start] != UNSEEN {
            continue;
        }
        path.clear();
        let mut cur = Some(start);
        while let Some(i) = cur {
            if walk_of[i] == start {
                // Back at an entity of this walk: everything from it on is a cycle.
                if let Some(pos) = path.iter().position(|&x| x == i) {
                    for &x in &path[pos..] {
                        on_cycle[x] = true;
                    }
                }
                break;
            }
            if walk_of[i] != UNSEEN {
                break;
            }
            walk_of[i] = start;
            path.push(i);
            cur = ents[i].parent.and_then(slot);
        }
    }
    on_cycle
}

/// Semantic checks over one scene: parents, cycles, references and component
/// dependencies.
/// `label` names what is checked in messages, such as `scene "level-1"`.
fn check_scene(label: &str, path: &str, ents: &[EntityDef]) -> R<()> {
    // Sorted (id, index) pairs: lookups are binary searches, so hostile
    // scenes with thousands of entities stay fast.
    let mut index: Vec<(u32, usize)> = ents.iter().enumerate().map(|(i, e)| (e.id, i)).collect();
    sort::sort(&mut index);
    // Report the ID whose repeat comes first in the file.
    if let Some(i) = index
        .windows(2)
        .filter(|w| w[0].0 == w[1].0)
        .map(|w| w[1].1)
        .min()
    {
        return fail(
            path,
            format!("{label}: entity id {} is duplicated", ents[i].id),
        );
    }
    let slot = |id: u32| {
        index
            .binary_search_by_key(&id, |x| x.0)
            .ok()
            .map(|k| index[k].1)
    };
    let find = |id: u32| slot(id).map(|i| &ents[i]);
    let on_cycle = parent_cycles(ents, &slot);
    for (i, e) in ents.iter().enumerate() {
        let c = &e.components;
        let here = format!("{label}: entity {}", e.id);
        if let Some(pid) = e.parent {
            let Some(parent) = find(pid) else {
                return fail(path, format!("{here} has missing parent {pid}"));
            };
            let pc = &parent.components;
            if (c.transform2d.is_some() && pc.transform2d.is_none())
                || (c.transform3d.is_some() && pc.transform3d.is_none())
            {
                return fail(
                    path,
                    format!("{here} and its parent {pid} must use the same transform kind"),
                );
            }
            if on_cycle[i] {
                return fail(path, format!("{here} is part of a parent cycle"));
            }
        }
        let needs = |ok: bool, what: &str, dep: &str| -> R<()> {
            if ok {
                Ok(())
            } else {
                fail(path, format!("{here}: {what} needs {dep}"))
            }
        };
        needs(
            c.sprite.is_none() || c.transform2d.is_some(),
            "SpriteRenderer",
            "Transform2D",
        )?;
        needs(
            c.sprite_animator.is_none() || c.sprite.is_some(),
            "SpriteAnimator",
            "SpriteRenderer",
        )?;
        needs(
            c.tilemap.is_none() || c.transform2d.is_some(),
            "Tilemap2D",
            "Transform2D",
        )?;
        needs(
            c.text.is_none() || c.transform2d.is_some(),
            "Text2D",
            "Transform2D",
        )?;
        needs(
            c.dialogue.is_none() || c.transform2d.is_some(),
            "DialoguePlayer",
            "Transform2D",
        )?;
        needs(
            c.parallax.is_none() || c.transform2d.is_some(),
            "Parallax2D",
            "Transform2D",
        )?;
        needs(
            c.camera2d.is_none() || c.transform2d.is_some(),
            "Camera2D",
            "Transform2D",
        )?;
        needs(
            c.collider2d.is_none() || c.transform2d.is_some(),
            "Collider2D",
            "Transform2D",
        )?;
        needs(
            c.mesh.is_none() || c.transform3d.is_some(),
            "MeshRenderer",
            "Transform3D",
        )?;
        needs(
            c.camera3d.is_none() || c.transform3d.is_some(),
            "Camera3D",
            "Transform3D",
        )?;
        needs(
            c.collider3d.is_none() || c.transform3d.is_some(),
            "Collider3D",
            "Transform3D",
        )?;
        needs(
            c.animation.is_none() || c.transform2d.is_some() || c.transform3d.is_some(),
            "AnimationPlayer",
            "a transform",
        )?;
        needs(
            c.bone.is_none() || c.transform3d.is_some(),
            "Bone",
            "Transform3D",
        )?;
        if c.controller2d.is_some() {
            let solid_rect = matches!(
                c.collider2d,
                Some(Collider2D {
                    shape: Shape2D::Rect { .. },
                    trigger: false,
                    ..
                })
            );
            needs(
                solid_rect,
                "CharacterController2D",
                "a non-trigger rect Collider2D",
            )?;
            needs(
                e.parent.is_none(),
                "CharacterController2D",
                "an entity without a parent",
            )?;
        }
        needs(
            c.body3d.is_none() || e.parent.is_none(),
            "Body3D",
            "an entity without a parent",
        )?;
        if c.controller3d.is_some() {
            let solid_box = matches!(
                c.collider3d,
                Some(Collider3D {
                    shape: Shape3D::Box { .. },
                    trigger: false,
                    ..
                })
            );
            needs(
                solid_box,
                "CharacterController3D",
                "a non-trigger box Collider3D",
            )?;
            needs(
                e.parent.is_none(),
                "CharacterController3D",
                "an entity without a parent",
            )?;
        }
        if let Some(Camera2D {
            follow: Some(t), ..
        }) = c.camera2d
        {
            needs(
                find(t).is_some_and(|x| x.components.transform2d.is_some()),
                "Camera2D.follow",
                "an entity with Transform2D",
            )?;
        }
        if let Some(Camera3D {
            follow: Some(t), ..
        }) = c.camera3d
        {
            needs(
                find(t).is_some_and(|x| x.components.transform3d.is_some()),
                "Camera3D.follow",
                "an entity with Transform3D",
            )?;
        }
    }
    Ok(())
}

fn tint_or_white(o: &Obj, key: &str) -> R<u32> {
    match o.get(key) {
        Some(v) => color(v, &o.at(key)),
        None => Ok(rgba(255, 255, 255, 255)),
    }
}

fn opt_bool(o: &Obj, key: &str, default: bool) -> R<bool> {
    match o.get(key) {
        Some(v) => boolean(v, &o.at(key)),
        None => Ok(default),
    }
}

fn opt_float(o: &Obj, key: &str, default: f32, lo: f32, hi: f32) -> R<f32> {
    match o.get(key) {
        Some(v) => float(v, &o.at(key), lo, hi),
        None => Ok(default),
    }
}

fn opt_entity(o: &Obj, key: &str) -> R<Option<u32>> {
    match o.get(key) {
        Some(v) => Ok(Some(whole(v, &o.at(key), 1, i64::from(u32::MAX))?)),
        None => Ok(None),
    }
}

fn asset_ref(p: &Project, o: &Obj, key: &str, kind: AssetKind) -> R<AssetHandle> {
    let path = o.at(key);
    let id = name_id(o.req(key)?, &path, b"_-")?;
    let Some(h) = p.asset_handle(id) else {
        return fail(&path, format!("asset \"{id}\" does not exist"));
    };
    match p.asset(h) {
        Some(a) if a.kind == kind => Ok(h),
        _ => fail(&path, format!("asset \"{id}\" is not {}", kind_name(kind))),
    }
}

fn kind_name(k: AssetKind) -> &'static str {
    match k {
        AssetKind::Atlas => "an atlas",
        AssetKind::Texture => "a texture",
        AssetKind::Mesh => "a mesh",
        AssetKind::Script => "a script",
        AssetKind::Sound => "a sound",
        AssetKind::Effect => "an effect",
    }
}

fn layer_mask(o: &Obj) -> R<(u8, u32)> {
    let layer = match o.get("layer") {
        Some(v) => whole(v, &o.at("layer"), 0, 31)?,
        None => 0,
    };
    let mask = match o.get("mask") {
        Some(v) => whole(v, &o.at("mask"), 0, i64::from(u32::MAX))?,
        None => u32::MAX,
    };
    Ok((layer, mask))
}

fn load_components(
    p: &Project,
    markers: &mut MarkerTable,
    v: &Value,
    path: &str,
) -> R<ComponentDefs> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "Transform2D",
        "Transform3D",
        "Tags",
        "SpriteRenderer",
        "SpriteAnimator",
        "Tilemap2D",
        "Text2D",
        "DialoguePlayer",
        "Parallax2D",
        "Camera2D",
        "Collider2D",
        "CharacterController2D",
        "MeshRenderer",
        "Camera3D",
        "Light",
        "ParticleEmitter",
        "Trail",
        "Collider3D",
        "Body3D",
        "CharacterController3D",
        "AnimationPlayer",
        "Bone",
        "Script",
        "SoundSource",
    ])?;
    let mut c = ComponentDefs::default();
    if o.get("Transform2D").is_some() && o.get("Transform3D").is_some() {
        return fail(path, "must NOT have both Transform2D and Transform3D");
    }
    if let Some(v) = o.get("Transform2D") {
        let t = Obj::new(v, &o.at("Transform2D"))?;
        t.allow(&["position", "rotation", "scale"])?;
        c.transform2d = Some(Transform2D {
            position: match t.get("position") {
                Some(v) => vec2(v, &t.at("position"))?,
                None => Vec2::ZERO,
            },
            rotation: opt_float(&t, "rotation", 0.0, -BIG, BIG)?,
            scale: match t.get("scale") {
                Some(v) => vec2(v, &t.at("scale"))?,
                None => Vec2::ONE,
            },
        });
    }
    if let Some(v) = o.get("Transform3D") {
        let t = Obj::new(v, &o.at("Transform3D"))?;
        t.allow(&["position", "rotation", "scale"])?;
        let rotation = match t.get("rotation") {
            Some(v) => {
                let [x, y, z, w] = floats::<4>(v, &t.at("rotation"), -BIG, BIG)?;
                let q = Quat::new(x, y, z, w);
                let len2 = x * x + y * y + z * z + w * w;
                if len2.is_nan() || len2 <= 1.0e-6 {
                    return fail(
                        &t.at("rotation"),
                        "must be a non-zero quaternion [x, y, z, w]",
                    );
                }
                q.normalize()
            }
            None => Quat::IDENTITY,
        };
        c.transform3d = Some(Transform3D {
            position: match t.get("position") {
                Some(v) => vec3(v, &t.at("position"))?,
                None => Vec3::ZERO,
            },
            rotation,
            scale: match t.get("scale") {
                Some(v) => vec3(v, &t.at("scale"))?,
                None => Vec3::ONE,
            },
        });
    }
    if let Some(v) = o.get("Tags") {
        let a = array(v, &o.at("Tags"))?;
        for (i, t) in a.iter().enumerate() {
            let s = string(t, &format!("{}/{i}", o.at("Tags")), 64)?.to_string();
            c.tags.push(s);
        }
        let mut names: Vec<&str> = c.tags.iter().map(String::as_str).collect();
        if has_duplicates(&mut names) {
            return fail(&o.at("Tags"), "must NOT have duplicate items");
        }
    }
    if let Some(v) = o.get("SpriteRenderer") {
        let s = Obj::new(v, &o.at("SpriteRenderer"))?;
        s.allow(&[
            "atlas", "frame", "layer", "order", "pivot", "tint", "flipX", "flipY", "blend",
            "space", "visible", "palette",
        ])?;
        let atlas = asset_ref(p, &s, "atlas", AssetKind::Atlas)?;
        let Some(sheet) = p.asset(atlas).and_then(|a| a.sheet.as_ref()) else {
            return fail(&s.at("atlas"), "is not an atlas");
        };
        let frame = match s.get("frame") {
            Some(v) => whole(v, &s.at("frame"), 0, i64::from(sheet.frames()) - 1)?,
            None => 0,
        };
        let pivot = match s.get("pivot") {
            Some(v) => vec2(v, &s.at("pivot"))?,
            None => sheet.pivot(frame),
        };
        c.sprite = Some(SpriteRenderer {
            atlas,
            frame,
            palette: worn(&s, sheet)?,
            layer: match s.get("layer") {
                Some(v) => whole(v, &s.at("layer"), LOWEST_LAYER, HIGHEST_LAYER)?,
                None => 0,
            },
            order: match s.get("order") {
                Some(v) => whole(v, &s.at("order"), LOWEST_LAYER, HIGHEST_LAYER)?,
                None => 0,
            },
            pivot,
            sheet_pivot: s.get("pivot").is_none(),
            tint: tint_or_white(&s, "tint")?,
            flip_x: opt_bool(&s, "flipX", false)?,
            flip_y: opt_bool(&s, "flipY", false)?,
            blend: match s.get("blend") {
                None => Blend::Alpha,
                Some(v) => match string(v, &s.at("blend"), 16)? {
                    "alpha" => Blend::Alpha,
                    "additive" => Blend::Additive,
                    _ => return fail(&s.at("blend"), "must be one of \"alpha\", \"additive\""),
                },
            },
            space: space(&s)?,
            visible: opt_bool(&s, "visible", true)?,
        });
        if let Some(v) = o.get("SpriteAnimator") {
            c.sprite_animator = Some(load_sprite_animator(
                v,
                &o.at("SpriteAnimator"),
                sheet,
                markers,
            )?);
        }
    } else if o.get("SpriteAnimator").is_some() {
        return fail(path, "SpriteAnimator needs SpriteRenderer");
    }
    if let Some(v) = o.get("Tilemap2D") {
        c.tilemap = Some(load_tilemap(p, v, &o.at("Tilemap2D"))?);
    }
    if let Some(v) = o.get("Text2D") {
        c.text = Some(load_text(p, v, &o.at("Text2D"))?);
    }
    if let Some(v) = o.get("DialoguePlayer") {
        c.dialogue = Some(story::load_player(p, v, &o.at("DialoguePlayer"))?);
    }
    if let Some(v) = o.get("Parallax2D") {
        c.parallax = Some(load_parallax(v, &o.at("Parallax2D"))?);
    }
    if let Some(v) = o.get("Camera2D") {
        let s = Obj::new(v, &o.at("Camera2D"))?;
        s.allow(&["zoom", "follow", "offset", "bounds"])?;
        let bounds = match s.get("bounds") {
            Some(v) => {
                let b = floats::<4>(v, &s.at("bounds"), -BIG, BIG)?;
                if b[2] <= b[0] || b[3] <= b[1] {
                    return fail(
                        &s.at("bounds"),
                        "must be [minX, minY, maxX, maxY] with max > min",
                    );
                }
                Some(b)
            }
            None => None,
        };
        c.camera2d = Some(Camera2D {
            zoom: opt_float(&s, "zoom", 1.0, 0.01, 100.0)?,
            follow: opt_entity(&s, "follow")?,
            offset: match s.get("offset") {
                Some(v) => vec2(v, &s.at("offset"))?,
                None => Vec2::ZERO,
            },
            bounds,
        });
    }
    if let Some(v) = o.get("Collider2D") {
        let s = Obj::new(v, &o.at("Collider2D"))?;
        s.allow(&[
            "shape", "size", "radius", "offset", "trigger", "layer", "mask",
        ])?;
        let shape = match string(s.req("shape")?, &s.at("shape"), 16)? {
            "rect" => {
                if s.get("radius").is_some() {
                    return fail(&s.at("radius"), "a rect has no radius");
                }
                let [w, h] = floats::<2>(s.req("size")?, &s.at("size"), 0.01, BIG)?;
                Shape2D::Rect {
                    half: Vec2::new(w * 0.5, h * 0.5),
                }
            }
            "circle" => {
                if s.get("size").is_some() {
                    return fail(&s.at("size"), "a circle has no size");
                }
                Shape2D::Circle {
                    radius: float(s.req("radius")?, &s.at("radius"), 0.01, BIG)?,
                }
            }
            _ => return fail(&s.at("shape"), "must be one of \"rect\", \"circle\""),
        };
        let (layer, mask) = layer_mask(&s)?;
        c.collider2d = Some(Collider2D {
            shape,
            offset: match s.get("offset") {
                Some(v) => vec2(v, &s.at("offset"))?,
                None => Vec2::ZERO,
            },
            trigger: opt_bool(&s, "trigger", false)?,
            layer,
            mask,
        });
    }
    if let Some(v) = o.get("CharacterController2D") {
        let s = Obj::new(v, &o.at("CharacterController2D"))?;
        s.allow(&[
            "view",
            "speed",
            "acceleration",
            "jumpSpeed",
            "gravity",
            "maxFallSpeed",
            "coyoteTime",
        ])?;
        let from_above = match s.get("view") {
            None => false,
            Some(v) => match string(v, &s.at("view"), 16)? {
                "side" => false,
                "top" => true,
                _ => return fail(&s.at("view"), "must be one of \"side\", \"top\""),
            },
        };
        c.controller2d = Some(CharacterController2D {
            from_above,
            speed: opt_float(&s, "speed", 90.0, 0.0, 1.0e4)?,
            acceleration: opt_float(&s, "acceleration", 900.0, 0.0, 1.0e6)?,
            jump_speed: opt_float(&s, "jumpSpeed", 260.0, 0.0, 1.0e4)?,
            gravity: opt_float(&s, "gravity", 900.0, 0.0, 1.0e5)?,
            max_fall_speed: opt_float(&s, "maxFallSpeed", 400.0, 0.0, 1.0e4)?,
            coyote_time: opt_float(&s, "coyoteTime", 0.1, 0.0, 1.0)?,
            enabled: true,
            velocity: Vec2::ZERO,
            grounded: false,
            coyote: 0.0,
            facing_left: false,
        });
    }
    if let Some(v) = o.get("MeshRenderer") {
        let s = Obj::new(v, &o.at("MeshRenderer"))?;
        s.allow(&[
            "mesh",
            "texture",
            "textureScale",
            "tint",
            "unlit",
            "doubleSided",
            "visible",
            "glow",
            "glowStrength",
            "otherSide",
            "fog",
            "relief",
            "gloss",
            "metal",
            "sway",
            "edge",
            "blend",
            "range",
        ])?;
        let mesh = asset_ref(p, &s, "mesh", AssetKind::Mesh)?;
        let sway = opt_float(&s, "sway", 0.0, 0.0, 1.0)?;
        let edge = opt_float(&s, "edge", 0.0, 0.0, 1.0)?;
        let blend = match s.get("blend") {
            None => None,
            Some(v) => match string(v, &s.at("blend"), 16)? {
                "glass" => Some(Through::Glass),
                "light" => Some(Through::Light),
                _ => return fail(&s.at("blend"), "must be one of \"glass\", \"light\""),
            },
        };
        if sway > 0.0 && (edge > 0.0 || blend.is_some()) {
            return fail(
                &s.at("sway"),
                "what the wind moves has no edge and no blend",
            );
        }
        c.mesh = Some(MeshRenderer {
            mesh,
            joints: p.asset(mesh).map_or(&[][..], |a| &a.joints).into(),
            texture: if s.get("texture").is_some() {
                asset_ref(p, &s, "texture", AssetKind::Texture)?
            } else {
                0
            },
            tint: tint_or_white(&s, "tint")?,
            unlit: opt_bool(&s, "unlit", false)?,
            double_sided: opt_bool(&s, "doubleSided", false)?,
            visible: opt_bool(&s, "visible", true)?,
            texture_scale: match s.get("textureScale") {
                Some(v) => float(v, &s.at("textureScale"), 0.01, 1.0e3)?,
                None => 0.0,
            },
            glow: if s.get("glow").is_some() {
                asset_ref(p, &s, "glow", AssetKind::Texture)?
            } else {
                0
            },
            glow_strength: opt_float(&s, "glowStrength", 1.0, 0.0, 4.0)?,
            other_side: match s.get("otherSide") {
                None => None,
                Some(v) => match string(v, &s.at("otherSide"), 16)? {
                    "part" => Some(OtherSide::Part),
                    "window" => Some(OtherSide::Window),
                    _ => {
                        return fail(&s.at("otherSide"), "must be one of \"part\", \"window\"");
                    }
                },
            },
            fog: opt_bool(&s, "fog", true)?,
            skin: [
                opt_float(&s, "relief", 0.0, 0.0, 1.0)?,
                opt_float(&s, "gloss", 0.0, 0.0, 1.0)?,
                opt_float(&s, "metal", 0.0, 0.0, 1.0)?,
                sway,
            ],
            edge,
            blend,
            range: match s.get("range") {
                None => None,
                Some(v) => {
                    let at = s.at("range");
                    let r = floats::<2>(v, &at, 0.0, 1.0e6)?;
                    if r[0] >= r[1] {
                        return fail(&at, "must be [from, to] with to greater than from");
                    }
                    Some(r)
                }
            },
        });
    }
    if let Some(v) = o.get("Camera3D") {
        let s = Obj::new(v, &o.at("Camera3D"))?;
        s.allow(&["fovY", "near", "far", "follow", "offset", "lookOffset"])?;
        let near = opt_float(&s, "near", 0.1, 0.001, 1.0e4)?;
        let far = opt_float(&s, "far", 100.0, 0.01, 1.0e6)?;
        if far <= near {
            return fail(&o.at("Camera3D"), "far must be greater than near");
        }
        c.camera3d = Some(Camera3D {
            fov_y: opt_float(&s, "fovY", 60.0, 10.0, 120.0)? * (PI / 180.0),
            near,
            far,
            follow: opt_entity(&s, "follow")?,
            offset: match s.get("offset") {
                Some(v) => vec3(v, &s.at("offset"))?,
                None => Vec3::new(0.0, 4.0, 8.0),
            },
            look_offset: match s.get("lookOffset") {
                Some(v) => vec3(v, &s.at("lookOffset"))?,
                None => Vec3::new(0.0, 1.0, 0.0),
            },
        });
    }
    if let Some(v) = o.get("Light") {
        c.light = Some(load_light(
            v,
            &o.at("Light"),
            c.transform2d.is_some(),
            c.transform3d.is_some(),
        )?);
    }
    if let Some(v) = o.get("ParticleEmitter") {
        let path = o.at("ParticleEmitter");
        let flat = c.transform2d.is_some();
        if !flat && c.transform3d.is_none() {
            return fail(&path, "needs a Transform2D or a Transform3D");
        }
        c.particles = Some(particles::load_emitter(p, v, &path, flat)?);
    }
    if let Some(v) = o.get("Trail") {
        let path = o.at("Trail");
        if c.transform3d.is_none() {
            return fail(&path, "needs a Transform3D");
        }
        c.trail = Some(load_trail(v, &path)?);
    }
    if let Some(v) = o.get("Body3D") {
        let path = o.at("Body3D");
        if c.transform3d.is_none() {
            return fail(&path, "needs a Transform3D");
        }
        if o.get("Collider3D").is_some() || o.get("CharacterController3D").is_some() {
            return fail(
                &path,
                "is loose; it cannot have a Collider3D or a CharacterController3D, too",
            );
        }
        c.body3d = Some(load_body(v, &path)?);
    }
    if let Some(v) = o.get("Collider3D") {
        let s = Obj::new(v, &o.at("Collider3D"))?;
        s.allow(&[
            "shape", "size", "radius", "offset", "trigger", "layer", "mask",
        ])?;
        let shape = match string(s.req("shape")?, &s.at("shape"), 16)? {
            "box" => {
                if s.get("radius").is_some() {
                    return fail(&s.at("radius"), "a box has no radius");
                }
                let [x, y, z] = floats::<3>(s.req("size")?, &s.at("size"), 0.001, BIG)?;
                Shape3D::Box {
                    half: Vec3::new(x * 0.5, y * 0.5, z * 0.5),
                }
            }
            "sphere" => {
                if s.get("size").is_some() {
                    return fail(&s.at("size"), "a sphere has no size");
                }
                Shape3D::Sphere {
                    radius: float(s.req("radius")?, &s.at("radius"), 0.001, BIG)?,
                }
            }
            _ => return fail(&s.at("shape"), "must be one of \"box\", \"sphere\""),
        };
        let (layer, mask) = layer_mask(&s)?;
        c.collider3d = Some(Collider3D {
            shape,
            offset: match s.get("offset") {
                Some(v) => vec3(v, &s.at("offset"))?,
                None => Vec3::ZERO,
            },
            trigger: opt_bool(&s, "trigger", false)?,
            layer,
            mask,
        });
    }
    if let Some(v) = o.get("CharacterController3D") {
        let s = Obj::new(v, &o.at("CharacterController3D"))?;
        s.allow(&[
            "speed",
            "acceleration",
            "jumpSpeed",
            "gravity",
            "maxFallSpeed",
            "turnSpeed",
            "coyoteTime",
            "stepHeight",
        ])?;
        c.controller3d = Some(CharacterController3D {
            speed: opt_float(&s, "speed", 4.0, 0.0, 1.0e3)?,
            acceleration: opt_float(&s, "acceleration", 30.0, 0.0, 1.0e5)?,
            jump_speed: opt_float(&s, "jumpSpeed", 6.0, 0.0, 1.0e3)?,
            gravity: opt_float(&s, "gravity", 18.0, 0.0, 1.0e4)?,
            max_fall_speed: opt_float(&s, "maxFallSpeed", 20.0, 0.0, 1.0e3)?,
            turn_speed: opt_float(&s, "turnSpeed", 10.0, 0.0, 1.0e3)?,
            coyote_time: opt_float(&s, "coyoteTime", 0.1, 0.0, 1.0)?,
            step_height: opt_float(&s, "stepHeight", 0.0, 0.0, 100.0)?,
            enabled: true,
            velocity: Vec3::ZERO,
            grounded: false,
            coyote: 0.0,
            yaw: 0.0,
        });
    }
    if let Some(v) = o.get("AnimationPlayer") {
        c.animation = Some(load_animation_player(
            p,
            v,
            &o.at("AnimationPlayer"),
            markers,
        )?);
    }
    if let Some(v) = o.get("Bone") {
        let b = Obj::new(v, &o.at("Bone"))?;
        b.allow(&["tip"])?;
        c.bone = Some(Bone {
            tip: match b.get("tip") {
                Some(v) => vec3(v, &b.at("tip"))?,
                None => Vec3::ZERO,
            },
        });
    }
    if let Some(v) = o.get("Script") {
        c.script = Some(load_script(p, v, &o.at("Script"))?);
    }
    if let Some(v) = o.get("SoundSource") {
        let deep = c.transform3d.is_some();
        c.sound = Some(sounds::load_source(
            p,
            markers,
            v,
            &o.at("SoundSource"),
            deep,
        )?);
    }
    Ok(c)
}

/// Whether something is drawn in the world or on the screen.
/// The sun, or a lamp: that one is somewhere, so it needs a transform.
fn load_light(v: &Value, path: &str, in2d: bool, in3d: bool) -> R<Light> {
    let s = Obj::new(v, path)?;
    let lamp = match s.get("kind") {
        None => false,
        Some(v) => match string(v, &s.at("kind"), 16)? {
            "sun" => false,
            "lamp" => true,
            _ => return fail(&s.at("kind"), "must be one of \"sun\", \"lamp\""),
        },
    };
    if !lamp {
        s.allow(&["kind", "direction", "color", "ambient", "ground"])?;
    } else if in3d {
        s.allow(&["kind", "color", "range", "intensity", "cone", "direction"])?;
    } else if in2d {
        s.allow(&["kind", "color", "range", "intensity"])?;
    } else {
        return fail(path, "a lamp needs a Transform2D or a Transform3D");
    }
    let direction = match s.get("direction") {
        Some(v) => vec3(v, &s.at("direction"))?,
        None if lamp => Vec3::new(0.0, -1.0, 0.0),
        None => Vec3::new(-0.4, -1.0, -0.3),
    };
    if direction.length().is_nan() || direction.length() <= 1.0e-6 {
        return fail(&s.at("direction"), "must not be zero");
    }
    let usual = match (lamp, in3d) {
        (false, _) => 0.0,
        (true, true) => 8.0,
        (true, false) => 64.0,
    };
    let cone = opt_float(&s, "cone", 360.0, 1.0, 360.0)?;
    Ok(Light {
        direction: direction.normalize(),
        color: tint_or_white(&s, "color")?,
        ambient: match s.get("ambient") {
            Some(v) => color(v, &s.at("ambient"))?,
            None => rgba(64, 64, 64, 255),
        },
        ground: match s.get("ground") {
            Some(v) => Some(color(v, &s.at("ground"))?),
            None => None,
        },
        range: opt_float(&s, "range", usual, 0.01, 1.0e5)?,
        intensity: opt_float(&s, "intensity", 1.0, 0.0, 16.0)?,
        cone: if cone >= 360.0 {
            -1.0
        } else {
            math::cos(cone * PI / 360.0)
        },
    })
}

fn space(o: &Obj) -> R<Space> {
    match o.get("space") {
        None => Ok(Space::World),
        Some(v) => match string(v, &o.at("space"), 16)? {
            "world" => Ok(Space::World),
            "screen" => Ok(Space::Screen),
            _ => fail(&o.at("space"), "must be one of \"world\", \"screen\""),
        },
    }
}

fn load_text(p: &Project, v: &Value, path: &str) -> R<Text2D> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "atlas", "text", "width", "align", "valign", "layer", "order", "tint", "shadow", "space",
        "visible", "speed",
    ])?;
    let atlas = asset_ref(p, &o, "atlas", AssetKind::Atlas)?;
    if p.asset(atlas)
        .and_then(|a| a.sheet.as_ref())
        .is_none_or(|s| s.font.is_none())
    {
        return fail(
            &o.at("atlas"),
            "is a sheet without a font: it does not say which characters its frames show",
        );
    }
    let layer = |key: &str| -> R<i16> {
        match o.get(key) {
            Some(v) => whole(v, &o.at(key), LOWEST_LAYER, HIGHEST_LAYER),
            None => Ok(0),
        }
    };
    let side = |key: &str, names: [&str; 3]| -> R<Align> {
        let Some(v) = o.get(key) else {
            return Ok(Align::Start);
        };
        let word = string(v, &o.at(key), 16)?;
        match names.iter().position(|n| *n == word) {
            Some(0) => Ok(Align::Start),
            Some(1) => Ok(Align::Middle),
            Some(2) => Ok(Align::End),
            _ => fail(
                &o.at(key),
                format!(
                    "must be one of \"{}\", \"{}\", \"{}\"",
                    names[0], names[1], names[2]
                ),
            ),
        }
    };
    Ok(Text2D {
        atlas,
        text: match o.get("text") {
            Some(Value::String(s)) if s.is_empty() => "".into(),
            Some(v) => {
                let text = string(v, &o.at("text"), MAX_TEXT)?;
                variables::check_text(p, text, &o.at("text"))?;
                text.into()
            }
            None => "".into(),
        },
        width: match o.get("width") {
            Some(v) => whole(v, &o.at("width"), 0, 4096)?,
            None => 0,
        },
        align: side("align", ["left", "center", "right"])?,
        valign: side("valign", ["top", "middle", "bottom"])?,
        layer: layer("layer")?,
        order: layer("order")?,
        tint: tint_or_white(&o, "tint")?,
        shadow: match o.get("shadow") {
            Some(v) => color(v, &o.at("shadow"))?,
            None => 0,
        },
        space: space(&o)?,
        visible: opt_bool(&o, "visible", true)?,
        speed: opt_float(&o, "speed", 0.0, 0.0, 1000.0)?,
        age: 0,
    })
}

fn load_tilemap(p: &Project, v: &Value, path: &str) -> R<Tilemap2D> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "atlas", "cell", "layer", "order", "tint", "visible", "solid", "chunks", "palette",
    ])?;
    let atlas = asset_ref(p, &o, "atlas", AssetKind::Atlas)?;
    let Some(sheet) = p.asset(atlas).and_then(|a| a.sheet.as_ref()) else {
        return fail(&o.at("atlas"), "is not an atlas");
    };
    let cell = match o.get("cell") {
        Some(v) => ints::<2>(v, &o.at("cell"), 1, 1024)?,
        None => {
            let [_, _, w, h] = sheet.frame_rect(0);
            [i64::from(w), i64::from(h)]
        }
    };
    let cell = cell.map(|v| u16::try_from(v).unwrap_or(1));
    let mut map = Tilemap2D::new(atlas, cell, Rc::clone(&sheet.solids));
    if let Some(v) = o.get("layer") {
        map.layer = whole(v, &o.at("layer"), LOWEST_LAYER, HIGHEST_LAYER)?;
    }
    if let Some(v) = o.get("order") {
        map.order = whole(v, &o.at("order"), LOWEST_LAYER, HIGHEST_LAYER)?;
    }
    map.palette = worn(&o, sheet)?;
    map.tint = tint_or_white(&o, "tint")?;
    map.visible = opt_bool(&o, "visible", true)?;
    map.solid = opt_bool(&o, "solid", true)?;
    let Some(v) = o.get("chunks") else {
        return Ok(map);
    };
    let path = o.at("chunks");
    let chunks = array(v, &path)?;
    if chunks.len() > MAX_CHUNKS {
        return fail(&path, format!("at most {MAX_CHUNKS} chunks"));
    }
    let last = i64::from(sheet.frames()) - 1;
    for (i, item) in chunks.iter().enumerate() {
        let k = Obj::new(item, &format!("{path}/{i}"))?;
        k.allow(&["at", "tiles"])?;
        let reach = i64::from(CHUNK_REACH);
        let [x, y] = ints::<2>(k.req("at")?, &k.at("at"), -reach, reach - 1)?;
        let list = array(k.req("tiles")?, &k.at("tiles"))?;
        if list.len() != CHUNK_TILES {
            return fail(
                &k.at("tiles"),
                format!("must have exactly {CHUNK_TILES} items"),
            );
        }
        let mut tiles = [EMPTY; CHUNK_TILES];
        for (j, (slot, v)) in tiles.iter_mut().zip(list).enumerate() {
            // The path is worked out only for a tile that is wrong: a level has thousands of them.
            *slot = match v {
                Value::Number(n) if *n >= -1.0 && *n <= last as f64 && math::floor64(*n) == *n => {
                    *n as i16
                }
                _ => wrong_tile(v, &format!("{}/{j}", k.at("tiles")), last)?,
            };
        }
        if !map.add_chunk(Chunk::new(x as i32, y as i32, tiles)) {
            return fail(&k.at("at"), format!("there are two chunks at [{x}, {y}]"));
        }
    }
    Ok(map)
}

/// What is wrong with a tile that is neither a frame of the sheet nor empty.
fn wrong_tile(v: &Value, path: &str, last: i64) -> R<i16> {
    int(v, path, -1, last).map(|n| n as i16)
}

fn load_parallax(v: &Value, path: &str) -> R<Parallax2D> {
    let o = Obj::new(v, path)?;
    o.allow(&["factor", "repeat", "scroll"])?;
    let pair = |key: &str, default: f32, lo: f32, hi: f32| -> R<Vec2> {
        match o.get(key) {
            Some(v) => floats::<2>(v, &o.at(key), lo, hi).map(|[x, y]| Vec2::new(x, y)),
            None => Ok(Vec2::new(default, default)),
        }
    };
    Ok(Parallax2D {
        factor: pair("factor", 0.5, -8.0, 8.0)?,
        repeat: pair("repeat", 0.0, 0.0, 65536.0)?,
        scroll: pair("scroll", 0.0, -8192.0, 8192.0)?,
        scrolled: Vec2::ZERO,
    })
}

fn load_script(p: &Project, v: &Value, path: &str) -> R<ScriptRef> {
    let o = Obj::new(v, path)?;
    o.allow(&["script", "props"])?;
    let asset = asset_ref(p, &o, "script", AssetKind::Script)?;
    let props = match o.get("props") {
        Some(v) => canonical_props(v, &o.at("props"))?,
        None => String::from("{}"),
    };
    Ok(ScriptRef { asset, props })
}

/// Checks script properties (an object of numbers, booleans, strings and
/// flat arrays of those) and returns them as compact JSON with the keys
/// sorted, so equal properties always give equal text.
fn canonical_props(v: &Value, path: &str) -> R<String> {
    let Value::Object(entries) = v else {
        return fail(path, format!("must be object, found {}", v.type_name()));
    };
    if entries.len() > MAX_SCRIPT_PROPS {
        return fail(path, format!("at most {MAX_SCRIPT_PROPS} properties"));
    }
    let mut sorted: Vec<&(String, Value)> = entries.iter().collect();
    sort::sort_by(&mut sorted, |a, b| a.0 < b.0);
    let scalar = |v: &Value, at: &str| -> R<()> {
        match v {
            Value::Bool(_) => Ok(()),
            Value::Number(n) if n.is_finite() => Ok(()),
            Value::String(s) if s.chars().count() <= 128 => Ok(()),
            Value::String(_) => fail(at, "strings are at most 128 characters"),
            other => fail(
                at,
                format!(
                    "must be a number, boolean, string or flat array of those, found {}",
                    other.type_name()
                ),
            ),
        }
    };
    let mut out = String::from("{");
    for (i, (key, value)) in sorted.iter().map(|e| (&e.0, &e.1)).enumerate() {
        let at = format!("{path}/{key}");
        let kb = key.as_bytes();
        let key_ok = !kb.is_empty()
            && kb.len() <= 32
            && (kb[0].is_ascii_alphabetic() || kb[0] == b'_')
            && kb.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_')
            && !matches!(key.as_str(), "__proto__" | "constructor" | "prototype");
        if !key_ok {
            return fail(
                &at,
                "property names match ^[A-Za-z_][A-Za-z0-9_]{0,31}$ and cannot be __proto__, constructor or prototype",
            );
        }
        match value {
            Value::Array(items) => {
                if items.len() > 16 {
                    return fail(&at, "arrays have at most 16 items");
                }
                for (k, item) in items.iter().enumerate() {
                    scalar(item, &format!("{at}/{k}"))?;
                }
            }
            other => scalar(other, &at)?,
        }
        if i > 0 {
            out.push(',');
        }
        json::write_string(&mut out, key);
        out.push(':');
        json::write_value(&mut out, value);
    }
    out.push('}');
    if out.len() > MAX_SCRIPT_PROPS_BYTES {
        return fail(
            path,
            format!("at most {MAX_SCRIPT_PROPS_BYTES} bytes of JSON"),
        );
    }
    Ok(out)
}

fn load_prefabs(p: &Project, markers: &mut MarkerTable, v: &Value) -> R<Vec<PrefabDef>> {
    let a = array(v, "/prefabs")?;
    if a.len() > MAX_PREFABS {
        return fail("/prefabs", format!("at most {MAX_PREFABS} prefabs"));
    }
    let mut out: Vec<PrefabDef> = Vec::new();
    for (i, item) in a.iter().enumerate() {
        let path = format!("/prefabs/{i}");
        let o = Obj::new(item, &path)?;
        o.allow(&["id", "name", "components"])?;
        let id = name_id(o.req("id")?, &o.at("id"), b"_-")?.to_string();
        if out.iter().any(|x| x.id == id) {
            return fail(&o.at("id"), format!("prefab id \"{id}\" is duplicated"));
        }
        let name = string(o.req("name")?, &o.at("name"), 128)?.to_string();
        let components = load_components(p, markers, o.req("components")?, &o.at("components"))?;
        if components.camera2d.is_some_and(|c| c.follow.is_some())
            || components.camera3d.is_some_and(|c| c.follow.is_some())
        {
            return fail(
                &o.at("components"),
                "a prefab's camera cannot follow an entity (entity ids belong to scenes)",
            );
        }
        // Reuse the scene checks on a one-entity scene.
        let single = [EntityDef {
            id: 1,
            name: name.clone(),
            parent: None,
            components: components.clone(),
        }];
        check_scene(&format!("prefab \"{id}\""), &path, &single)?;
        out.push(PrefabDef {
            id,
            name,
            components,
        });
    }
    Ok(out)
}

/// Reads a clip's optional `events` list: `(position, name)` pairs where
/// `at` reads and checks the position key. Returns them sorted by position
/// (stable, so ties keep file order).
fn clip_events<T: Copy + PartialOrd>(
    c: &Obj,
    markers: &mut MarkerTable,
    key: &str,
    at: impl Fn(&Value, &str) -> R<T>,
) -> R<Vec<(T, Marker)>> {
    let Some(v) = c.get("events") else {
        return Ok(Vec::new());
    };
    let path = c.at("events");
    let a = array(v, &path)?;
    if a.len() > MAX_CLIP_EVENTS {
        return fail(
            &path,
            format!("must NOT have more than {MAX_CLIP_EVENTS} items"),
        );
    }
    let mut out = Vec::with_capacity(a.len());
    for (i, item) in a.iter().enumerate() {
        let eo = Obj::new(item, &format!("{path}/{i}"))?;
        eo.allow(&[key, "name"])?;
        let pos = at(eo.req(key)?, &eo.at(key))?;
        let name = string(eo.req("name")?, &eo.at("name"), 64)?;
        if !id_pattern(name, b"_-") {
            return fail(
                &eo.at("name"),
                "event names must match \"^[a-z0-9][a-z0-9_-]{0,63}$\"",
            );
        }
        out.push((pos, markers.intern(name)));
    }
    sort_events(&mut out);
    Ok(out)
}

/// Sorts a clip's events by position; ties keep their order. (An insertion
/// sort: a clip has at most 128 events, laid out there and back.)
fn sort_events<T: Copy + PartialOrd>(events: &mut [(T, Marker)]) {
    for i in 1..events.len() {
        let mut j = i;
        while j > 0 && events[j - 1].0 > events[j].0 {
            events.swap(j - 1, j);
            j -= 1;
        }
    }
}

/// How a clip repeats, from its `loop` member.
#[derive(Clone, Copy, PartialEq)]
enum Repeat {
    Loop,
    Once,
    ThereAndBack,
}

fn clip_repeat(c: &Obj) -> R<Repeat> {
    match c.get("loop") {
        None | Some(Value::Bool(true)) => Ok(Repeat::Loop),
        Some(Value::Bool(false)) => Ok(Repeat::Once),
        Some(Value::String(s)) if s == "pingpong" => Ok(Repeat::ThereAndBack),
        Some(_) => fail(&c.at("loop"), "must be true, false or \"pingpong\""),
    }
}

/// The clip a clip names to follow it. Whether that clip exists is checked
/// when all clips are known.
fn clip_next(c: &Obj, repeat: Repeat) -> R<Option<String>> {
    let Some(v) = c.get("next") else {
        return Ok(None);
    };
    let name = string(v, &c.at("next"), 64)?;
    if repeat != Repeat::Once {
        return fail(
            &c.at("next"),
            "only a clip that plays once has a next clip (set \"loop\" to false)",
        );
    }
    Ok(Some(name.to_string()))
}

/// Lays frames out there and back: a, b, c, d becomes a, b, c, d, c, b. The
/// events of the frames that come twice fire both times.
fn sprite_there_and_back(frames: &mut Vec<u32>, events: &mut Vec<(usize, Marker)>) {
    let n = frames.len();
    if n < 3 {
        return;
    }
    let back: Vec<u32> = frames[1..n - 1].iter().rev().copied().collect();
    frames.extend(back);
    let again: Vec<(usize, Marker)> = events
        .iter()
        .filter(|(f, _)| *f > 0 && *f < n - 1)
        .map(|&(f, m)| (2 * (n - 1) - f, m))
        .collect();
    events.extend(again);
    sort_events(events);
}

/// The clips of a sheet or of one entity, for a sheet of `frames` frames.
fn load_sprite_clips(
    v: &Value,
    path: &str,
    frames: u32,
    markers: &mut MarkerTable,
) -> R<Vec<SpriteClip>> {
    let clips_o = Obj::new(v, path)?;
    if clips_o.entries.is_empty() || clips_o.entries.len() > 64 {
        return fail(&clips_o.path, "must have 1 to 64 clips");
    }
    let mut clips = Vec::new();
    for (name, def) in clips_o.entries {
        let cp = clips_o.at(name);
        if !id_pattern(name, b"_-") {
            return fail(&cp, "clip names must match \"^[a-z0-9][a-z0-9_-]{0,63}$\"");
        }
        let c = Obj::new(def, &cp)?;
        c.allow(&["frames", "fps", "loop", "next", "events"])?;
        let fa = array(c.req("frames")?, &c.at("frames"))?;
        if fa.is_empty() || fa.len() > 256 {
            return fail(&c.at("frames"), "must have 1 to 256 frames");
        }
        let mut list = Vec::with_capacity(fa.len());
        for (i, f) in fa.iter().enumerate() {
            list.push(whole(
                f,
                &format!("{}/{i}", c.at("frames")),
                0,
                i64::from(frames) - 1,
            )?);
        }
        let count = list.len();
        let mut events = clip_events(&c, markers, "frame", |v, p| {
            let f: usize = whole(v, p, 0, 255)?;
            if f >= count {
                return fail(p, "event frame must index the clip's frames");
            }
            Ok(f)
        })?;
        let repeat = clip_repeat(&c)?;
        if repeat == Repeat::ThereAndBack {
            sprite_there_and_back(&mut list, &mut events);
        }
        clips.push(SpriteClip {
            name: name.clone(),
            frames: list,
            fps: float(c.req("fps")?, &c.at("fps"), 0.01, 120.0)?,
            looping: repeat != Repeat::Once,
            next: clip_next(&c, repeat)?,
            events,
        });
    }
    Ok(clips)
}

/// Every clip named by a `next` of `clips` must be one of them or of `sheet`.
fn check_next(clips: &[SpriteClip], sheet: &[SpriteClip], path: &str) -> R<()> {
    for c in clips {
        if let Some(next) = &c.next
            && find_clip(clips, sheet, next).is_none()
        {
            return fail(
                &format!("{path}/{}/next", c.name),
                format!("clip \"{next}\" does not exist"),
            );
        }
    }
    Ok(())
}

/// An animator plays its own clips and those of its sheet. The sheet's list is
/// attached when the whole project is loaded (`finish_clips`).
fn load_sprite_animator(
    v: &Value,
    path: &str,
    sheet: &Sheet,
    markers: &mut MarkerTable,
) -> R<SpriteAnimator> {
    let o = Obj::new(v, path)?;
    o.allow(&["clips", "clip", "playing"])?;
    let clips = match o.get("clips") {
        Some(v) => load_sprite_clips(v, &o.at("clips"), sheet.frames(), markers)?,
        None => Vec::new(),
    };
    check_next(&clips, &sheet.clips, &o.at("clips"))?;
    let start = string(o.req("clip")?, &o.at("clip"), 64)?;
    let Some(clip) = find_clip(&clips, &sheet.clips, start) else {
        return fail(&o.at("clip"), format!("clip \"{start}\" does not exist"));
    };
    Ok(SpriteAnimator {
        clips: Rc::new(clips),
        sheet_clips: Rc::new(Vec::new()),
        clip,
        playing: opt_bool(&o, "playing", true)?,
        time: 0.0,
        finished: false,
        fresh: true,
    })
}

/// Lays a keyframe clip out there and back over twice its duration.
fn keys_there_and_back(clip: &mut AnimClip) {
    let end = clip.duration;
    for t in &mut clip.tracks {
        let back: Vec<(f32, f32)> = t
            .keys
            .iter()
            .rev()
            .filter(|k| k.0 < end)
            .map(|&(time, v)| (2.0 * end - time, v))
            .collect();
        t.keys.extend(back);
    }
    let again: Vec<(f32, Marker)> = clip
        .events
        .iter()
        .filter(|(t, _)| *t > 0.0 && *t < end)
        .map(|&(t, m)| (2.0 * end - t, m))
        .collect();
    clip.events.extend(again);
    sort_events(&mut clip.events);
    clip.duration = 2.0 * end;
}

/// The names of the other entities that the tracks of a player's clips move,
/// sorted, each once, without those that its model has already. What is wrong
/// with a track is said when it is read.
fn moved_names(clips: &Obj, known: &[String]) -> R<Vec<String>> {
    let mut names: Vec<String> = Vec::new();
    for (_, clip) in clips.entries {
        let Some(Value::Array(tracks)) = clip.get("tracks") else {
            continue;
        };
        let moved = tracks.iter().take(MAX_TRACKS).map(|t| t.get("target"));
        for name in moved.chain([clip.get("over")]) {
            let Some(Value::String(name)) = name else {
                continue;
            };
            if known.binary_search(name).is_ok() {
                continue;
            }
            if let Err(i) = names.binary_search(name) {
                names.insert(i, name.clone());
            }
            if known.len() + names.len() > MAX_TARGETS {
                return fail(
                    &clips.path,
                    format!("must move at most {MAX_TARGETS} other entities"),
                );
            }
        }
    }
    Ok(names)
}

/// A list of movements, and the names that they move besides `known`: those
/// of the model whose movements the same figure has.
fn load_moves(
    v: &Value,
    path: &str,
    known: &[String],
    markers: &mut MarkerTable,
) -> R<(Vec<AnimClip>, Vec<String>)> {
    let clips_o = Obj::new(v, path)?;
    if clips_o.entries.is_empty() || clips_o.entries.len() > 64 {
        return fail(&clips_o.path, "must have 1 to 64 clips");
    }
    let targets = moved_names(&clips_o, known)?;
    let mut clips = Vec::new();
    for (name, def) in clips_o.entries {
        let cp = clips_o.at(name);
        if !id_pattern(name, b"_-") {
            return fail(&cp, "clip names must match \"^[a-z0-9][a-z0-9_-]{0,63}$\"");
        }
        let c = Obj::new(def, &cp)?;
        c.allow(&[
            "duration",
            "loop",
            "next",
            "interpolation",
            "over",
            "imported",
            "tracks",
            "events",
        ])?;
        check_mark(&c, "imported")?;
        let duration = float(c.req("duration")?, &c.at("duration"), 0.001, 3600.0)?;
        let between = match c.get("interpolation") {
            None => Between::Linear,
            Some(v) => match string(v, &c.at("interpolation"), 16)? {
                "linear" => Between::Linear,
                "smooth" => Between::Smooth,
                "step" => Between::Step,
                _ => {
                    return fail(
                        &c.at("interpolation"),
                        "must be one of \"linear\", \"smooth\", \"step\"",
                    );
                }
            },
        };
        let ta = array(c.req("tracks")?, &c.at("tracks"))?;
        if ta.is_empty() || ta.len() > MAX_TRACKS {
            return fail(
                &c.at("tracks"),
                format!("must have 1 to {MAX_TRACKS} tracks"),
            );
        }
        let slot_of = |v: &Value, path: &str| -> R<usize> {
            let name = string(v, path, 128)?;
            let nobody = 1 + known.len() + targets.len();
            Ok(slot_among(known, &targets, name).unwrap_or(nobody))
        };
        let over = match c.get("over") {
            None => None,
            Some(v) => Some(slot_of(v, &c.at("over"))?),
        };
        let mut tracks = Vec::new();
        for (ti, t) in ta.iter().enumerate() {
            let tp = format!("{}/{ti}", c.at("tracks"));
            let to = Obj::new(t, &tp)?;
            to.allow(&["target", "property", "keys"])?;
            let slot = match to.get("target") {
                None => 0,
                Some(v) => slot_of(v, &to.at("target"))?,
            };
            let property = match string(to.req("property")?, &to.at("property"), 16)? {
                "position.x" => AnimProperty::PositionX,
                "position.y" => AnimProperty::PositionY,
                "position.z" => AnimProperty::PositionZ,
                "rotation" => AnimProperty::Rotation,
                "rotation.x" => AnimProperty::RotationX,
                "rotation.y" | "yaw" => AnimProperty::Yaw,
                "rotation.z" => AnimProperty::RotationZ,
                "scale" => AnimProperty::Scale,
                "scale.x" => AnimProperty::ScaleX,
                "scale.y" => AnimProperty::ScaleY,
                "scale.z" => AnimProperty::ScaleZ,
                _ => {
                    return fail(
                        &to.at("property"),
                        "must be one of \"position.x\", \"position.y\", \"position.z\", \"rotation\", \"rotation.x\", \"rotation.y\", \"rotation.z\", \"yaw\", \"scale\", \"scale.x\", \"scale.y\", \"scale.z\"",
                    );
                }
            };
            let ka = array(to.req("keys")?, &to.at("keys"))?;
            if ka.is_empty() || ka.len() > 1024 {
                return fail(&to.at("keys"), "must have 1 to 1024 keys");
            }
            let mut keys: Vec<(f32, f32)> = Vec::with_capacity(ka.len());
            for (ki, k) in ka.iter().enumerate() {
                let kp = format!("{}/{ki}", to.at("keys"));
                let [t, val] = floats::<2>(k, &kp, -BIG, BIG)?;
                if t < 0.0 || t > duration {
                    return fail(&kp, "key time must be within the clip duration");
                }
                if keys.last().is_some_and(|(pt, _)| *pt >= t) {
                    return fail(&kp, "key times must increase");
                }
                keys.push((t, val));
            }
            tracks.push(AnimTrack {
                slot,
                property,
                keys,
            });
        }
        let events = clip_events(&c, markers, "time", |v, p| {
            let t = float(v, p, 0.0, 3600.0)?;
            if t > duration {
                return fail(p, "event time must be within the clip duration");
            }
            Ok(t)
        })?;
        let repeat = clip_repeat(&c)?;
        let mut clip = AnimClip {
            name: name.clone(),
            duration,
            looping: repeat != Repeat::Once,
            next: clip_next(&c, repeat)?,
            over,
            between,
            tracks,
            events,
        };
        if repeat == Repeat::ThereAndBack {
            keys_there_and_back(&mut clip);
        }
        clips.push(clip);
    }
    Ok((clips, targets))
}

/// Whether every clip that names a `next` one goes on with one that is there,
/// and from one for the whole body to another.
fn check_moves(clips: &[AnimClip], shared: &[AnimClip], path: &str) -> R<()> {
    for c in clips {
        let Some(next) = c.next.as_deref() else {
            continue;
        };
        let at = format!("{path}/{}/next", c.name);
        let Some(i) = find_clip(clips, shared, next) else {
            return fail(&at, format!("clip \"{next}\" does not exist"));
        };
        let over = |c: &AnimClip| c.over.is_some();
        if over(c) || pick_clip(clips, shared, i).is_some_and(over) {
            return fail(
                &at,
                "must go from one clip for the whole body to another: a clip with \"over\" ends by itself",
            );
        }
    }
    Ok(())
}

fn load_animation_player(
    p: &Project,
    v: &Value,
    path: &str,
    markers: &mut MarkerTable,
) -> R<(AnimationPlayer, StartTime)> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "clips",
        "model",
        "clip",
        "playing",
        "startTime",
        "speed",
        "blend",
    ])?;
    let model = match o.get("model") {
        None => 0,
        Some(_) => asset_ref(p, &o, "model", AssetKind::Mesh)?,
    };
    let shared = p.asset(model).map(|a| Rc::clone(&a.moves));
    let shared = shared.unwrap_or_default();
    if model != 0 && shared.clips.is_empty() {
        return fail(&o.at("model"), "must be a model with moves");
    }
    let (clips, targets) = match o.get("clips") {
        None if model != 0 => (Vec::new(), Vec::new()),
        _ => load_moves(o.req("clips")?, &o.at("clips"), &shared.targets, markers)?,
    };
    check_moves(&clips, &shared.clips, &o.at("clips"))?;
    let start = string(o.req("clip")?, &o.at("clip"), 64)?;
    let Some(clip) = find_clip(&clips, &shared.clips, start) else {
        return fail(&o.at("clip"), format!("clip \"{start}\" does not exist"));
    };
    if pick_clip(&clips, &shared.clips, clip).is_some_and(|c| c.over.is_some()) {
        return fail(
            &o.at("clip"),
            format!("must be a clip for the whole body, and \"{start}\" plays over another one"),
        );
    }
    let start_time = match o.get("startTime") {
        None => StartTime::At(0.0),
        Some(Value::String(s)) if s == "random" => StartTime::Random,
        Some(v) => StartTime::At(float(v, &o.at("startTime"), 0.0, 3600.0)?),
    };
    Ok((
        AnimationPlayer {
            playing: opt_bool(&o, "playing", true)?,
            speed: opt_float(&o, "speed", 1.0, 0.0, 16.0)?,
            blend: opt_float(&o, "blend", 0.0, 0.0, 10.0)?,
            model,
            ..AnimationPlayer::new(clips, targets, clip)
        },
        start_time,
    ))
}

#[cfg(test)]
mod tests {
    use alloc::format;

    use super::is_folder_beside;

    #[test]
    fn the_next_game_is_in_a_folder_beside_this_one() {
        for at in ["../chapter-2/", "../2/", "../the_end/"] {
            assert!(is_folder_beside(at), "{at}");
        }
        let long = format!("../{}/", "a".repeat(65));
        for at in [
            "", "../", "..//", "../a", "a/", "../../a/", "../a/b/", "../A/", "../-a/", "//a/",
            &long,
        ] {
            assert!(!is_folder_beside(at), "{at}");
        }
    }
}
