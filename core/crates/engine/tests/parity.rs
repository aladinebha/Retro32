//! Loader parity: the Rust loader must accept every example project and
//! reject every invalid fixture, each for its own defect. The TypeScript
//! validator (`tools/src/validate-projects.ts`) checks the same files against
//! the JSON Schema and its semantic rules.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use retro32_engine::project;
use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

/// Expected Rust error (substring of `path: message`) per fixture.
const EXPECTED: &[(&str, &str)] = &[
    (
        "atlas-without-grid.json",
        "/assets/0: must have required property 'grid'",
    ),
    ("bad-key-times.json", "key times must increase"),
    ("bad-project-id.json", "/id: must match pattern"),
    (
        "both-transforms.json",
        "must NOT have both Transform2D and Transform3D",
    ),
    (
        "circle-with-size.json",
        "/Collider2D/size: a circle has no size",
    ),
    (
        "controller-view.json",
        "CharacterController2D/view: must be one of \"side\", \"top\"",
    ),
    (
        "controller-without-collider.json",
        "CharacterController2D needs a non-trigger rect Collider2D",
    ),
    ("duplicate-entity-id.json", "entity id 1 is duplicated"),
    ("fog-order.json", "fogFar must be greater than fogNear"),
    (
        "follow-missing-target.json",
        "Camera2D.follow needs an entity with Transform2D",
    ),
    (
        "frame-out-of-range.json",
        "/SpriteRenderer/frame: must be between 0 and 3",
    ),
    (
        "future-version.json",
        "/schemaVersion: is 3: the project was made by a newer version of retro32",
    ),
    (
        "grid-too-large.json",
        "grid extends beyond 4096x4096 pixels",
    ),
    (
        "huge-number.json",
        "/Transform2D/position/0: must fit a 32-bit float",
    ),
    ("missing-clip.json", "clip \"run\" does not exist"),
    (
        "missing-engine-version.json",
        "must have required property 'engineVersion'",
    ),
    ("missing-parent.json", "has missing parent 9"),
    (
        "missing-render2d.json",
        "/settings: must have required property 'render2d'",
    ),
    ("parent-cycle.json", "is part of a parent cycle"),
    (
        "parent-transform-mismatch.json",
        "must use the same transform kind",
    ),
    (
        "sprite-without-transform.json",
        "SpriteRenderer needs Transform2D",
    ),
    ("unknown-asset.json", "asset \"missing\" does not exist"),
    (
        "unknown-component.json",
        "components: unknown property \"Teleporter\"",
    ),
    (
        "unknown-start-scene.json",
        "entryScene \"other\" does not exist",
    ),
    ("wrong-asset-kind.json", "asset \"hero\" is not a mesh"),
    (
        "mesh-sways-with-an-edge.json",
        "MeshRenderer/sway: what the wind moves has no edge and no blend",
    ),
    ("mesh-blend-word.json", "MeshRenderer/blend: must be one of"),
    (
        "picture-too-large.json",
        "/settings/render2d: a picture has at most 8847360 pixels",
    ),
    (
        "scene-picture-too-large.json",
        "/settings/render3d: a picture has at most 8847360 pixels",
    ),
    ("zero-quaternion.json", "must be a non-zero quaternion"),
    ("bone-without-transform.json", "Bone needs Transform3D"),
    (
        "track-property-word.json",
        "/tracks/0/property: must be one of",
    ),
    (
        "track-target-empty.json",
        "/tracks/0/target: must be a string of 1 to 128 characters",
    ),
    (
        "clip-interpolation-word.json",
        "/wave/interpolation: must be one of",
    ),
    ("player-backwards.json", "/AnimationPlayer/speed: must be"),
    (
        "player-too-many-targets.json",
        "/AnimationPlayer/clips: must move at most 256 other entities",
    ),
    (
        "model-with-shape.json",
        "/assets/0/shape: only built-in meshes have a shape",
    ),
    (
        "joints-on-a-cube.json",
        "/assets/0/joints: only models of the project have joints",
    ),
    (
        "joints-twice.json",
        "/assets/0/joints/1: must be the name of another bone",
    ),
    (
        "model-outside-assets.json",
        "/assets/0/source: must be a model",
    ),
    (
        "clip-mark.json",
        "/assets/0/imported/hash: must match pattern",
    ),
    (
        "body-without-bone.json",
        "/scenes/0/entities/3/components/MeshRenderer/mesh: bends with the bone \"Knee\", which is not below the same figure",
    ),
    ("shape-without-size.json", "/assets/0/shape/size/1: must be"),
    ("shape-too-round.json", "/assets/0/shape/segments: must be"),
    (
        "shape-with-three-colors.json",
        "/assets/0/shape/colors: must have 1 or 2 items",
    ),
    (
        "shape-on-texture.json",
        "/assets/0/shape: only meshes have a shape",
    ),
    ("duplicate-key.json", "duplicate key"),
    (
        "event-frame-out-of-range.json",
        "/events/0/frame: event frame must index the clip's frames",
    ),
    (
        "event-after-clip-end.json",
        "/events/1/time: event time must be within the clip duration",
    ),
    (
        "script-bad-source.json",
        "/assets/0/source: must be a script path such as",
    ),
    (
        "picture-bad-source.json",
        "/assets/0/source: must be a picture of the project such as",
    ),
    (
        "picture-outside-assets.json",
        "/assets/0/source: must be a picture of the project such as",
    ),
    (
        "mesh-from-picture.json",
        "/assets/0/source: must be a model of the project such as",
    ),
    (
        "script-wrong-asset-kind.json",
        "asset \"hero\" is not a script",
    ),
    (
        "script-props-proto.json",
        "cannot be __proto__, constructor or prototype",
    ),
    (
        "script-props-nested.json",
        "/Script/props/a: must be a number, boolean, string or flat array",
    ),
    (
        "script-props-too-large.json",
        "/Script/props: at most 2048 bytes of JSON",
    ),
    (
        "prefab-camera-follow.json",
        "a prefab's camera cannot follow an entity",
    ),
    (
        "prefab-duplicate-id.json",
        "/prefabs/1/id: prefab id \"p\" is duplicated",
    ),
    (
        "prefab-sprite-without-transform.json",
        "prefab \"p\": entity 1: SpriteRenderer needs Transform2D",
    ),
    (
        "tile-out-of-range.json",
        "/Tilemap2D/chunks/0/tiles/18: must be between -1 and 3",
    ),
    (
        "tile-chunk-twice.json",
        "/Tilemap2D/chunks/1/at: there are two chunks at [1, 2]",
    ),
    (
        "tile-chunk-short.json",
        "/Tilemap2D/chunks/0/tiles: must have exactly 256 items",
    ),
    (
        "tile-chunk-too-far.json",
        "/Tilemap2D/chunks/0/at/1: must be between -1024 and 1023",
    ),
    (
        "tilemap-without-transform.json",
        "Tilemap2D needs Transform2D",
    ),
    ("tilemap-from-texture.json", "asset \"sky\" is not an atlas"),
    (
        "parallax-factor.json",
        "/Parallax2D/factor/1: must be between -8 and 8",
    ),
    (
        "parallax-without-transform.json",
        "Parallax2D needs Transform2D",
    ),
    (
        "font-too-many-characters.json",
        "/assets/0/font/chars: names 5 characters, but the sheet has frames for 4",
    ),
    (
        "font-character-twice.json",
        "/assets/0/font/chars: has a character twice",
    ),
    (
        "font-widths.json",
        "/assets/0/font/widths: must have 4 items, one for each character",
    ),
    ("font-on-texture.json", "/assets/0/font"),
    (
        "text-without-font.json",
        "/Text2D/atlas: is a sheet without a font",
    ),
    ("text-without-transform.json", "Text2D needs Transform2D"),
    ("text-align-word.json", "/Text2D/align: must be one of"),
    ("text-too-long.json", "/Text2D/text: must"),
    (
        "story-missing-character.json",
        "/story/dialogues/0/passages/0/steps/0/who: character \"zoe\" does not exist",
    ),
    (
        "story-face-of-nobody.json",
        "/steps/0/face: needs a character",
    ),
    (
        "story-missing-passage.json",
        "/steps/0/choices/0/go: passage \"tea\" does not exist",
    ),
    (
        "story-missing-dialogue.json",
        "/steps/0/to: dialogue \"outro\" does not exist",
    ),
    (
        "story-duplicate-passage.json",
        "/story/dialogues/0/passages/1/id: passage id \"start\" is duplicated",
    ),
    (
        "story-duplicate-character.json",
        "/story/characters/1/id: character id \"mia\" is duplicated",
    ),
    (
        "story-unknown-step.json",
        "/steps/0/type: must be one of \"say\"",
    ),
    (
        "story-condition-with-two.json",
        "/steps/0/when: must be a variable with one of",
    ),
    (
        "story-variable-name.json",
        "/steps/0/var: variable names match",
    ),
    (
        "story-too-many-choices.json",
        "/steps/0/choices: must have 1 to 6 choices",
    ),
    ("story-too-deep.json", "steps are at most 8 deep in others"),
    (
        "story-missing-background.json",
        "/steps/0/clip: clip \"rain\" does not exist",
    ),
    (
        "story-missing-scene.json",
        "/steps/0/to: scene \"garden\" does not exist",
    ),
    (
        "story-scene-place-number.json",
        "/steps/0/at: must be string, found number",
    ),
    (
        "story-save-place-empty.json",
        "/steps/0/at: must be a string of 1 to 128 characters",
    ),
    (
        "story-save-to.json",
        "/passages/0/steps/0: unknown property \"to\"",
    ),
    (
        "player-missing-dialogue.json",
        "/DialoguePlayer/dialogue: dialogue \"outro\" does not exist",
    ),
    (
        "player-missing-passage.json",
        "/DialoguePlayer/passage: passage \"end\" does not exist",
    ),
    (
        "player-without-transform.json",
        "DialoguePlayer needs Transform2D",
    ),
    (
        "pointer-on-an-axis.json",
        "/settings/input/actions/move: unknown property \"pointer\"",
    ),
    (
        "atlas-grid-and-rects.json",
        "/assets/0: must NOT have both grid and rects",
    ),
    (
        "rect-outside.json",
        "/assets/0/rects/0: rectangle extends beyond 4096x4096 pixels",
    ),
    (
        "rect-empty.json",
        "/assets/0/rects/1/2: must be between 1 and 1024",
    ),
    (
        "frame-clip-missing.json",
        "/assets/0/frameData/0/clip: clip \"water\" does not exist",
    ),
    (
        "palette-color.json",
        "/assets/0/palettes/red/#0000FF: must be two colors",
    ),
    (
        "palette-missing.json",
        "/SpriteRenderer/palette: palette \"blue\" does not exist",
    ),
    (
        "frame-data-order.json",
        "/assets/0/frameData/1/frame: frames must increase",
    ),
    (
        "frame-data-out-of-range.json",
        "/assets/0/frameData/0/frame: must be between 0 and 3",
    ),
    (
        "bounds-empty.json",
        "/assets/0/bounds: width and height must be at least 0.01",
    ),
    (
        "sheet-clip-frame-out-of-range.json",
        "/assets/0/clips/walk/frames/0: must be between 0 and 3",
    ),
    (
        "clip-loop-word.json",
        "/assets/0/clips/walk/loop: must be true, false or \"pingpong\"",
    ),
    (
        "clip-next-on-loop.json",
        "/assets/0/clips/walk/next: only a clip that plays once has a next clip",
    ),
    (
        "clip-next-missing.json",
        "/assets/0/clips/jump/next: clip \"land\" does not exist",
    ),
    (
        "keyframe-over-next.json",
        "/AnimationPlayer/clips/a/next: must go from one clip for the whole body to another",
    ),
    (
        "keyframe-over-start.json",
        "/AnimationPlayer/clip: must be a clip for the whole body",
    ),
    (
        "keyframe-next-missing.json",
        "/AnimationPlayer/clips/a/next: clip \"b\" does not exist",
    ),
    (
        "texture-with-clips.json",
        "/assets/1/clips: only atlases have clips",
    ),
    (
        "detail-on-atlas.json",
        "/assets/0/detail: only textures have a detail",
    ),
    (
        "detail-of-itself.json",
        "/assets/1/detail/texture: must be another texture",
    ),
    (
        "detail-from-atlas.json",
        "/assets/1/detail/texture: \"hero\" is not a texture of the project",
    ),
    (
        "detail-without-size.json",
        "/assets/2/detail: must have required property",
    ),
    (
        "variables-in-version-1.json",
        "/variables: needs schemaVersion 2",
    ),
    (
        "variable-twice.json",
        "/variables/2/id: variable \"a\" is declared twice",
    ),
    (
        "variable-family-twice.json",
        "/variables/1/begins: family of variables \"door_\" is declared twice",
    ),
    (
        "variable-id-and-begins.json",
        "/variables/0: must have either an \"id\" or",
    ),
    (
        "variable-type-word.json",
        "/variables/0/type: must be one of \"any\"",
    ),
    (
        "variable-start-fraction.json",
        "/variables/0/start: does not fit the type of the variable",
    ),
    (
        "variable-start-outside.json",
        "/variables/0/start: must be between \"min\" and \"max\"",
    ),
    (
        "variable-min-above-max.json",
        "/variables/0/min: must not be greater than \"max\"",
    ),
    (
        "variable-text-with-max.json",
        "/variables/0/max: is only for a number",
    ),
    (
        "progress-twice.json",
        "/progress/1/id: progress id \"a\" is duplicated",
    ),
    ("progress-kind.json", "/progress/0/kind: must be one of"),
    (
        "progress-in-later.json",
        "/progress/0/in: \"b\" must stand before what is a part of it",
    ),
    (
        "progress-in-missing.json",
        "/progress/0/in: progress node \"b\" does not exist",
    ),
    (
        "progress-needs-missing.json",
        "/progress/0/needs/any/0/node: progress node \"b\" does not exist",
    ),
    (
        "progress-state-word.json",
        "/progress/0/needs/is: must be one of",
    ),
    (
        "progress-state-left-out.json",
        "/progress/0/needs: must have required property 'is'",
    ),
    (
        "progress-node-and-variable.json",
        "/progress/0/needs: unknown property \"var\"",
    ),
    (
        "progress-variable-missing.json",
        "/progress/0/done/var: variable \"heart\" is not declared",
    ),
    (
        "progress-start-scene.json",
        "/progress/0/start/scene: scene \"moon\" does not exist",
    ),
    (
        "progress-start-at.json",
        "/progress/0/start/at: scene \"garden\" has nothing called \"Old lantern\"",
    ),
    (
        "progress-reward-type.json",
        "/progress/0/gives/0/value: does not fit the type of the variable",
    ),
    (
        "progress-in-version-1.json",
        "/progress: needs schemaVersion 2",
    ),
    (
        "variable-keep-word.json",
        "/variables/0/keep: must be one of \"saved\", \"always\", \"never\"",
    ),
    (
        "variable-undeclared-set.json",
        "/steps/0/var: variable \"coin\" is not declared",
    ),
    (
        "variable-undeclared-condition.json",
        "/steps/0/when/any/1/var: variable \"key\" is not declared",
    ),
    (
        "variable-undeclared-line.json",
        "/steps/0/text: variable \"coin\" is not declared",
    ),
    (
        "variable-undeclared-choice.json",
        "/steps/0/choices/0/text: variable \"price\" is not declared",
    ),
    (
        "variable-undeclared-text.json",
        "/entities/0/components/Text2D/text: variable \"score\" is not declared",
    ),
    (
        "variable-undeclared-name.json",
        "/story/characters/0/name: variable \"player\" is not declared",
    ),
    (
        "variable-set-wrong-type.json",
        "/steps/0/value: does not fit the type of the variable",
    ),
    (
        "variable-add-to-text.json",
        "/steps/0/value: does not fit the type of the variable",
    ),
    (
        "variable-never-equal.json",
        "/steps/0/when/gt: does not fit the type of the variable",
    ),
    (
        "line-id-twice.json",
        "/steps/1/choices/0/id: line id \"intro.a1\" is duplicated",
    ),
    ("line-id-pattern.json", "/steps/0/id: must match pattern"),
    (
        "sound-without-seconds.json",
        "/assets/0: must have required property 'seconds'",
    ),
    (
        "sound-bad-source.json",
        "/assets/0/source: must be a sound of the project such as",
    ),
    (
        "sound-recipe-missing.json",
        "\"source\": \"builtin:tune\" and \"tune\" go together",
    ),
    (
        "sound-recipe-too-long.json",
        "/assets/0/tone: must be 0.01 to 30 seconds long",
    ),
    (
        "sound-not-a-note.json",
        "/assets/0/tune/tracks/0/notes/1: \"H2\" is not a note",
    ),
    (
        "sound-missing-instrument.json",
        "instrument \"harp\" does not exist",
    ),
    (
        "sound-loops-from-after-end.json",
        "/assets/0/loopFrom: must be before the end",
    ),
    (
        "sound-on-texture.json",
        "/assets/0/volume: only sounds have volume",
    ),
    (
        "sound-with-grid.json",
        "/assets/0/repeat: only textures repeat",
    ),
    (
        "music-from-texture.json",
        "/scenes/0/sound/music: asset \"crate\" is not a sound",
    ),
    (
        "source-far-before-near.json",
        "/SoundSource/far: must be greater than near",
    ),
    (
        "source-event-without-sound.json",
        "/SoundSource/on/step: asset \"stomp\" does not exist",
    ),
    (
        "story-sound-missing.json",
        "/steps/0/sound: asset \"bell\" does not exist",
    ),
    (
        "character-voice-from-texture.json",
        "/story/characters/0/voice: asset \"crate\" is not a sound",
    ),
    (
        "look-preset-unknown.json",
        "/scenes/0/look/preset: must be one of",
    ),
    (
        "look-one-colour.json",
        "/settings/look/palette/colors: must have 2 to 32",
    ),
    (
        "fade-too-long.json",
        "/scenes/0/fade/seconds: must be between 0 and 10",
    ),
    (
        "lamp-without-place.json",
        "/Light: a lamp needs a Transform2D or a Transform3D",
    ),
    ("sun-with-range.json", "range"),
    ("lamp-cone-in-2d.json", "cone"),
    (
        "emitter-without-place.json",
        "/ParticleEmitter: needs a Transform2D or a Transform3D",
    ),
    (
        "emitter-frames.json",
        "/ParticleEmitter/frame: must be between 0 and 4",
    ),
    (
        "emitter-direction.json",
        "/ParticleEmitter/direction: must have exactly 2 items",
    ),
    (
        "emitter-life.json",
        "/ParticleEmitter/life/0: must be between 0.02 and 60",
    ),
    ("trail-without-place.json", "/Trail: needs a Transform3D"),
    ("effect-of-another-kind.json", "must be a file of Effekseer"),
    ("effect-picture-missing.json", "Texture"),
    ("body-that-is-solid.json", "/Body3D: is loose"),
    (
        "body-without-size.json",
        "/Body3D: must have required property",
    ),
    ("glow-without-texture.json", "/MeshRenderer/glow"),
    (
        "wet-too-strong.json",
        "/environment/wet/strength: must be between 0 and 1",
    ),
    ("navigation-missing-corner.json", "/navigation/polygons/0/2"),
    (
        "cinematic-missing-scene.json",
        "/cinematics/0/scene: scene \"moon\" does not exist",
    ),
    (
        "cinematic-twice.json",
        "/cinematics/1/id: cinematic id \"film\" is duplicated",
    ),
    (
        "cinematic-once-number.json",
        "/cinematics/0/once: must be a variable that is true or false",
    ),
    (
        "cinematic-too-long.json",
        "/cinematics/0/seconds: must be between 0.1 and 600",
    ),
    (
        "cinematic-step-missing.json",
        "/steps/0/cinematic: cinematic \"film\" does not exist",
    ),
    (
        "cinematic-entity-elsewhere.json",
        "/tracks/0/entity: entity 99 is not in scene \"main\"",
    ),
    (
        "cinematic-key-order.json",
        "/tracks/0/keys/1/time: must be later than the one before it",
    ),
    (
        "cinematic-item-after-end.json",
        "/tracks/0/items/0/time: must be between 0 and 3",
    ),
    (
        "cinematic-clip-missing.json",
        "/items/0/clip: entity 2 has no clip \"fly\"",
    ),
    (
        "cinematic-lines-overlap.json",
        "/items/1/time: must not begin before the one before it ends",
    ),
    (
        "cinematic-text-on-picture.json",
        "/tracks/0/entity: must be an entity with Text2D",
    ),
    (
        "cinematic-sound-silent.json",
        "/items/0: must have required property 'sound'",
    ),
    (
        "cinematic-camera-without-centre.json",
        "/shots/0/keys/0: must have required property 'centre'",
    ),
    (
        "cinematic-camera-in-depth.json",
        "/tracks/0/view: the project has no such view",
    ),
    (
        "cinematic-two-cameras.json",
        "/tracks/1: is the second camera track for the same view",
    ),
    (
        "cinematic-place-in-depth.json",
        "/keys/0/position: must have exactly 2 items",
    ),
    (
        "cinematic-value-type.json",
        "/items/0/value: does not fit the type of the variable",
    ),
    (
        "cinematic-track-word.json",
        "/tracks/0/type: must be one of",
    ),
    (
        "mesh-range.json",
        "/MeshRenderer/range: must be [from, to] with to greater than from",
    ),
    (
        "moves-on-texture.json",
        "/assets/3/moves: only meshes have moves",
    ),
    (
        "moves-model-without.json",
        "/AnimationPlayer/model: must be a model with moves",
    ),
    (
        "moves-clip-missing.json",
        "/AnimationPlayer/clip: clip \"run\" does not exist",
    ),
    (
        "moves-next-missing.json",
        "/assets/0/moves/wave/next: clip \"run\" does not exist",
    ),
    (
        "player-without-clips.json",
        "/AnimationPlayer: must have required property 'clips'",
    ),
    (
        "line-voice-from-texture.json",
        "/steps/0/voice: asset \"hero\" is not a sound",
    ),
    (
        "text-of-nothing.json",
        "/texts/found: must be a string of 1 to 2000 characters",
    ),
];

fn json_files(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    v.sort();
    v
}

#[test]
fn examples_load() {
    let mut n = 0;
    for dir in std::fs::read_dir(root().join("examples")).unwrap() {
        let path = dir.unwrap().path().join("project.json");
        let bytes = std::fs::read(&path).unwrap();
        if let Err(e) = project::load(&bytes) {
            panic!("{} rejected: {e}", path.display());
        }
        n += 1;
    }
    assert!(n >= 5, "found {n} examples");
}

/// Small projects that use what the examples do not.
#[test]
fn valid_fixtures_load() {
    let files = json_files(&root().join("tests/fixtures/valid-projects"));
    assert!(!files.is_empty());
    for path in files {
        if let Err(e) = project::load(&std::fs::read(&path).unwrap()) {
            panic!("{} rejected: {e}", path.display());
        }
    }
}

#[test]
fn fixtures_are_rejected_for_their_own_defect() {
    let files = json_files(&root().join("tests/fixtures/invalid-projects"));
    assert_eq!(
        files.len(),
        EXPECTED.len(),
        "every fixture needs an expected Rust error"
    );
    for path in files {
        let name = path.file_name().unwrap().to_str().unwrap();
        let (_, want) = EXPECTED
            .iter()
            .find(|(f, _)| *f == name)
            .unwrap_or_else(|| panic!("{name} has no expected error"));
        let bytes = std::fs::read(&path).unwrap();
        match project::load(&bytes) {
            Ok(_) => panic!("{name} was accepted"),
            Err(e) => assert!(
                e.to_string().contains(want),
                "{name}: expected \"{want}\", got \"{e}\""
            ),
        }
    }
}

#[test]
fn loader_reports_json_syntax_errors_with_offsets() {
    let e = project::load(b"{\"schemaVersion\": 1,,}").unwrap_err();
    assert!(e.to_string().starts_with("invalid JSON at byte 20"), "{e}");
}
