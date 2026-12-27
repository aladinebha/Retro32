#![allow(clippy::unwrap_used, clippy::panic)]

extern crate std;

use super::*;
use std::{format, fs, path::PathBuf};

/// Inputs for the shared test vectors. The TypeScript reader tests decode the
/// same files and assert the same values, so changes here must be mirrored in
/// `renderer/src/protocol/frame-packet.test.ts`.
pub fn vector_sprites() -> (Sprites2DHeader, [Sprite2D; 2]) {
    let header = Sprites2DHeader {
        virtual_width: 320,
        virtual_height: 224,
        display_aspect: [4, 3],
        camera: [160.0, 112.0],
        zoom: 1.0,
        rotation: 0.0,
        flags: sprites_flags::PIXEL_SNAP,
    };
    let a = Sprite2D {
        layer: 1,
        order: 2,
        pivot: [8.0, 16.0],
        ..Sprite2D::new(7, [0, 0, 16, 16], [10.5, 20.25])
    };
    let b = Sprite2D {
        flags: sprite_flags::FLIP_X | sprite_flags::BLEND_ADDITIVE,
        tint: rgba(255, 128, 0, 200),
        scale: [2.0, -1.0],
        rotation: 0.5,
        ..Sprite2D::new(7, [16, 0, 16, 16], [-4.0, 300.0])
    };
    (header, [a, b])
}

pub fn vector_scene() -> (Scene3DHeader, [Draw3D; 1]) {
    let mut model = IDENTITY;
    model[12] = 1.0;
    model[13] = 2.0;
    model[14] = -3.0;
    let header = Scene3DHeader {
        view: IDENTITY,
        projection: IDENTITY,
        internal_width: 320,
        internal_height: 240,
        display_aspect: [4, 3],
        fog_color: rgba(40, 30, 60, 255),
        fog_near: 4.0,
        fog_far: 20.0,
        ambient: rgba(64, 64, 64, 255),
        light_dir: [0.0, -1.0, 0.0],
        light_color: rgba(255, 240, 220, 255),
        snap_precision: 1.0,
        affine: 0.75,
        color_bits: 5,
        dither: 1,
        dither_strength: 1.0,
        flags: scene3d_flags::FOG | scene3d_flags::LIGHTING,
        shadow_strength: 0.0,
        shadow_distance: 0.0,
        shadow_size: 0,
        wet_height: 0.0,
        wet: [0; 4],
        ground: rgba(64, 64, 64, 255),
        haze: 0.0,
    };
    let draw = Draw3D {
        mesh_id: 3,
        texture_id: 9,
        model,
        tint: rgba(255, 255, 255, 255),
        flags: 0,
        glow_id: 0,
        glow: 0.0,
        skin: [0; 4],
    };
    (header, [draw])
}

/// Everything that format 2.0 brought: a clear picture with a lamp, a flame
/// and shadows, a lit 2D pass, and a picture in four colours that fades.
fn write_atmosphere(w: &mut PacketWriter) {
    let (mut ch, mut draws) = vector_scene();
    ch.wet_height = 0.25;
    ch.wet = [160, 100, 128, 50];
    ch.ground = rgba(48, 40, 32, 255);
    draws[0].flags |= draw3d_flags::WINDOW | draw3d_flags::CLEAR;
    draws[0].glow_id = 9;
    draws[0].glow = 1.5;
    draws[0].skin = [128, 64, 32, 255];
    ch.haze = 0.5;
    let trail = [0.0f32, 0.5, 1.0].map(|x| TrailEdge {
        from: [x, 0.5, -4.0],
        to: [x, 1.5, -4.0],
        color_from: rgba(160, 200, 255, 0),
        color_to: rgba(160, 200, 255, 200),
        flags: trail_flags::ADDITIVE | if x == 0.0 { trail_flags::BEGINS } else { 0 },
    });
    ch.flags |= scene3d_flags::PIXEL_LIGHT | scene3d_flags::ANTIALIAS | scene3d_flags::SOFT_SHADOW;
    ch.shadow_strength = 0.75;
    ch.shadow_distance = 30.0;
    ch.shadow_size = 1024;
    let lamp = Light3D {
        position: [1.0, 2.5, -4.0],
        range: 6.0,
        direction: [0.0, -1.0, 0.0],
        cone: 0.5,
        color: rgba(255, 200, 120, 255),
        intensity: 1.5,
    };
    let flame = Billboard {
        atlas_id: 7,
        src: [0, 0, 16, 16],
        position: [1.0, 2.0, -4.0],
        size: [0.5, 0.25],
        rotation: 0.5,
        tint: rgba(255, 255, 255, 128),
        flags: sprite_flags::BLEND_ADDITIVE,
    };
    let mut desc = PassDesc::new(PassKind::Scene3D)
        .clear(rgba(40, 30, 60, 255))
        .clear_depth();
    desc.flags |= pass_flags::WINDOW | pass_flags::SMOOTH;
    w.scene_3d(
        desc,
        &ch,
        &Things3D {
            draws: &draws,
            lights: &[lamp],
            billboards: &[flame],
            trails: &trail,
            ..Things3D::default()
        },
    )
    .unwrap();
    let (sh, sprites) = vector_sprites();
    w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &sh, &sprites)
        .unwrap();
    let night = Lights2DHeader {
        virtual_width: sh.virtual_width,
        virtual_height: sh.virtual_height,
        display_aspect: sh.display_aspect,
        camera: sh.camera,
        zoom: sh.zoom,
        rotation: sh.rotation,
        ambient: rgba(40, 40, 80, 255),
    };
    let lantern = Light2D {
        position: [100.0, 50.5],
        radius: 64.0,
        color: rgba(255, 220, 160, 255),
        intensity: 1.25,
    };
    w.lights_2d(PassDesc::new(PassKind::Lights2D), &night, &[lantern])
        .unwrap();
    let finish = FinishHeader {
        glow: 0.5,
        glow_threshold: 0.75,
        glow_size: 0.125,
        grain: 0.25,
        vignette: 0.5,
        fade: 0.125,
        fade_color: rgba(1, 2, 3, 255),
        seed: 42,
        palette_dither: 1.0,
        palette_mode: PaletteMode::Brightness,
        bars: 0.25,
    };
    let greens = [
        rgba(15, 56, 15, 255),
        rgba(48, 98, 48, 255),
        rgba(139, 172, 15, 255),
        rgba(155, 188, 15, 255),
    ];
    w.picture_finish(&finish, &greens).unwrap();
}

fn build(name: &str) -> std::vec::Vec<u8> {
    let mut w = PacketWriter::new();
    w.begin();
    let (sh, sprites) = vector_sprites();
    let (ch, draws) = vector_scene();
    match name {
        "empty" => {}
        "sprites-2d" => w
            .sprites_2d(
                PassDesc::new(PassKind::Sprites2D).clear(rgba(0, 0, 0, 255)),
                &sh,
                &sprites,
            )
            .unwrap(),
        "scene-3d" => w
            .scene_3d(
                PassDesc::new(PassKind::Scene3D)
                    .clear(rgba(40, 30, 60, 255))
                    .clear_depth(),
                &ch,
                &Things3D {
                    draws: &draws,
                    ..Things3D::default()
                },
            )
            .unwrap(),
        "hybrid" => {
            w.scene_3d(
                PassDesc::new(PassKind::Scene3D)
                    .clear(rgba(40, 30, 60, 255))
                    .clear_depth(),
                &ch,
                &Things3D {
                    draws: &draws,
                    ..Things3D::default()
                },
            )
            .unwrap();
            w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &sh, &sprites)
                .unwrap();
        }
        "atmosphere" => write_atmosphere(&mut w),
        "bones" => {
            let bent = [
                draws[0],
                Draw3D {
                    model: IDENTITY,
                    flags: draw3d_flags::DOUBLE_SIDED | draw3d_flags::bent(1),
                    ..draws[0]
                },
            ];
            let still = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];
            let turned = [
                0.0, -1.0, 0.0, 0.5, 1.0, 0.0, 0.0, 1.25, 0.0, 0.0, 1.0, -4.0,
            ];
            w.scene_3d(
                PassDesc::new(PassKind::Scene3D),
                &ch,
                &Things3D {
                    draws: &bent,
                    bones: &[still, turned],
                    ..Things3D::default()
                },
            )
            .unwrap()
        }
        _ => unreachable!(),
    }
    let frame = if name == "empty" { 0 } else { 42 };
    w.finish(frame, 0, 1).unwrap().to_vec()
}

fn vectors_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../protocol/test-vectors")
}

const NAMES: [&str; 6] = [
    "empty",
    "sprites-2d",
    "scene-3d",
    "hybrid",
    "atmosphere",
    "bones",
];

/// Fails if the committed vectors differ from what the writer produces.
/// Regenerate with `R32_BLESS=1 cargo test -p retro32-frame-packet`.
#[test]
fn shared_test_vectors_match() {
    let bless = std::env::var_os("R32_BLESS").is_some();
    for name in NAMES {
        let bytes = build(name);
        let path = vectors_dir().join(format!("{name}.bin"));
        if bless {
            fs::write(&path, &bytes).unwrap();
        }
        let committed = fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        assert_eq!(
            committed, bytes,
            "vector {name} drifted; re-bless deliberately if the format changed"
        );
    }
}

#[test]
fn layout_sizes_and_alignment() {
    for name in NAMES {
        let bytes = build(name);
        assert_eq!(bytes.len() % 4, 0);
        assert_eq!(u32::from_le_bytes(bytes[0..4].try_into().unwrap()), MAGIC);
        assert_eq!(
            u32::from_le_bytes(bytes[24..28].try_into().unwrap()) as usize,
            bytes.len()
        );
        let passes = u32::from_le_bytes(bytes[16..20].try_into().unwrap()) as usize;
        for i in 0..passes {
            let d = HEADER_SIZE + i * PASS_DESC_SIZE;
            let off = u32::from_le_bytes(bytes[d + 24..d + 28].try_into().unwrap()) as usize;
            let len = u32::from_le_bytes(bytes[d + 28..d + 32].try_into().unwrap()) as usize;
            assert_eq!(off % 4, 0);
            assert!(off + len <= bytes.len());
        }
    }
    let (sh, sprites) = vector_sprites();
    let mut w = PacketWriter::new();
    w.begin();
    w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &sh, &sprites)
        .unwrap();
    let p = w.finish(0, 0, 0).unwrap();
    assert_eq!(
        p.len(),
        HEADER_SIZE + PASS_DESC_SIZE + SPRITES_2D_HEADER_SIZE + 2 * SPRITE_RECORD_SIZE
    );
    let (ch, draws) = vector_scene();
    w.begin();
    w.scene_3d(
        PassDesc::new(PassKind::Scene3D),
        &ch,
        &Things3D {
            draws: &draws,
            ..Things3D::default()
        },
    )
    .unwrap();
    let p = w.finish(0, 0, 0).unwrap();
    assert_eq!(
        p.len(),
        HEADER_SIZE + PASS_DESC_SIZE + SCENE_3D_HEADER_SIZE + DRAW_3D_RECORD_SIZE
    );
}

#[test]
fn writer_reuse_is_clean() {
    let mut w = PacketWriter::new();
    w.begin();
    let (sh, sprites) = vector_sprites();
    w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &sh, &sprites)
        .unwrap();
    let _ = w.finish(1, 0, 0).unwrap();
    w.begin();
    let e = w.finish(0, 0, 1).unwrap();
    assert_eq!(e, build("empty").as_slice());
}

#[test]
fn writer_rejects_what_the_reader_rejects() {
    let (sh, sprites) = vector_sprites();
    let (ch, draws) = vector_scene();
    let mut w = PacketWriter::new();
    let sprite_case = |w: &mut PacketWriter, h: Sprites2DHeader, s: Sprite2D| {
        w.begin();
        w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &h, &[s])
    };
    let base = sprites[0];
    assert!(sprite_case(&mut w, sh, base).is_ok());
    assert_eq!(
        sprite_case(&mut w, Sprites2DHeader { zoom: 0.0, ..sh }, base),
        Err(WriteError::Invalid("zoom"))
    );
    assert_eq!(
        sprite_case(
            &mut w,
            Sprites2DHeader {
                virtual_width: 0,
                ..sh
            },
            base
        ),
        Err(WriteError::Invalid("virtual resolution"))
    );
    assert_eq!(
        sprite_case(
            &mut w,
            Sprites2DHeader {
                display_aspect: [4, 0],
                ..sh
            },
            base
        ),
        Err(WriteError::Invalid("display aspect"))
    );
    assert_eq!(
        sprite_case(
            &mut w,
            sh,
            Sprite2D {
                position: [f32::NAN, 0.0],
                ..base
            }
        ),
        Err(WriteError::Invalid("sprite transform"))
    );
    assert_eq!(
        sprite_case(
            &mut w,
            sh,
            Sprite2D {
                flags: 2 << sprite_flags::BLEND_SHIFT,
                ..base
            }
        ),
        Err(WriteError::Invalid("sprite blend mode"))
    );
    assert_eq!(
        sprite_case(
            &mut w,
            sh,
            Sprite2D {
                flags: 1 << 12,
                ..base
            }
        ),
        Err(WriteError::Invalid("sprite flags"))
    );
    w.begin();
    let mut desc = PassDesc::new(PassKind::Sprites2D);
    desc.viewport = [0, 0, 10, 10];
    assert_eq!(
        w.sprites_2d(desc, &sh, &sprites),
        Err(WriteError::Invalid("pass viewport (reserved)"))
    );

    let scene_case = |w: &mut PacketWriter, h: Scene3DHeader, d: Draw3D| {
        w.begin();
        w.scene_3d(
            PassDesc::new(PassKind::Scene3D),
            &h,
            &Things3D {
                draws: &[d],
                ..Things3D::default()
            },
        )
    };
    let d0 = draws[0];
    assert!(scene_case(&mut w, ch, d0).is_ok());
    assert_eq!(
        scene_case(&mut w, Scene3DHeader { affine: 1.5, ..ch }, d0),
        Err(WriteError::Invalid("affine"))
    );
    assert_eq!(
        scene_case(
            &mut w,
            Scene3DHeader {
                color_bits: 9,
                ..ch
            },
            d0
        ),
        Err(WriteError::Invalid("color bits"))
    );
    assert_eq!(
        scene_case(&mut w, Scene3DHeader { dither: 2, ..ch }, d0),
        Err(WriteError::Invalid("dither mode"))
    );
    assert_eq!(
        scene_case(
            &mut w,
            Scene3DHeader {
                snap_precision: -1.0,
                ..ch
            },
            d0
        ),
        Err(WriteError::Invalid("snap precision"))
    );
    assert_eq!(
        scene_case(&mut w, ch, Draw3D { mesh_id: 0, ..d0 }),
        Err(WriteError::Invalid("draw mesh id"))
    );
    let mut bad = d0;
    bad.model[3] = f32::INFINITY;
    assert_eq!(
        scene_case(&mut w, ch, bad),
        Err(WriteError::Invalid("model matrix"))
    );

    w.begin();
    for _ in 0..MAX_PASSES {
        w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &sh, &[])
            .unwrap();
    }
    assert_eq!(
        w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &sh, &[]),
        Err(WriteError::Invalid("pass count"))
    );
}

#[test]
fn writer_rejects_lights_and_effects_that_the_reader_rejects() {
    let (ch, draws) = vector_scene();
    let mut w = PacketWriter::new();
    let lamp = Light3D {
        position: [0.0; 3],
        range: 1.0,
        direction: [0.0, -1.0, 0.0],
        cone: -1.0,
        color: 0,
        intensity: 1.0,
    };
    let mut scene = |h: Scene3DHeader, lights: &[Light3D]| {
        w.begin();
        w.scene_3d(
            PassDesc::new(PassKind::Scene3D),
            &h,
            &Things3D {
                draws: &draws,
                lights,
                ..Things3D::default()
            },
        )
    };
    assert_eq!(scene(ch, &[lamp; MAX_LIGHTS_3D]), Ok(()));
    let bad = |what| Err(WriteError::Invalid(what));
    assert_eq!(scene(ch, &[lamp; MAX_LIGHTS_3D + 1]), bad("light count"));
    assert_eq!(
        scene(ch, &[Light3D { range: 0.0, ..lamp }]),
        bad("light range")
    );
    assert_eq!(
        scene(ch, &[Light3D { cone: 1.5, ..lamp }]),
        bad("light cone")
    );
    let dark = Scene3DHeader {
        shadow_strength: 2.0,
        ..ch
    };
    assert_eq!(scene(dark, &[]), bad("shadow strength"));
    let nowhere = Scene3DHeader {
        shadow_size: 512,
        ..ch
    };
    assert_eq!(scene(nowhere, &[]), bad("shadow distance"));

    let mut finish = |h: FinishHeader, colors: usize| {
        w.begin();
        w.picture_finish(&h, &std::vec![0; colors])
    };
    let none = FinishHeader::default();
    assert_eq!(finish(none, 0), Ok(()));
    assert_eq!(finish(none, MAX_PALETTE), Ok(()));
    assert_eq!(finish(none, 1), bad("palette size"));
    assert_eq!(finish(none, MAX_PALETTE + 1), bad("palette size"));
    assert_eq!(finish(FinishHeader { glow: 5.0, ..none }, 0), bad("glow"));
    assert_eq!(finish(FinishHeader { fade: 1.5, ..none }, 0), bad("finish"));
}

#[test]
fn a_mesh_bends_only_with_bones_that_are_there() {
    let (ch, draws) = vector_scene();
    let mut w = PacketWriter::new();
    let mut case = |first: u32, bones: &[BoneRows]| {
        let d = Draw3D {
            flags: draw3d_flags::bent(first),
            ..draws[0]
        };
        w.begin();
        w.scene_3d(
            PassDesc::new(PassKind::Scene3D),
            &ch,
            &Things3D {
                draws: &[d],
                bones,
                ..Things3D::default()
            },
        )
    };
    assert!(case(1, &[[0.0; 12]; 2]).is_ok());
    assert_eq!(
        case(2, &[[0.0; 12]; 2]),
        Err(WriteError::Invalid("first bone"))
    );
    assert_eq!(case(0, &[[f32::NAN; 12]]), Err(WriteError::Invalid("bone")));
}

#[test]
fn broken_trails_and_glows_are_refused() {
    let mut w = PacketWriter::new();
    let (ch, [d]) = vector_scene();
    let edge = TrailEdge {
        from: [0.0; 3],
        to: [0.0, 1.0, 0.0],
        color_from: 0,
        color_to: u32::MAX,
        flags: trail_flags::BEGINS,
    };
    let mut case = |h: Scene3DHeader, d: Draw3D, t: TrailEdge| {
        w.begin();
        let desc = PassDesc::new(PassKind::Scene3D);
        w.scene_3d(
            desc,
            &h,
            &Things3D {
                draws: &[d],
                trails: &[t],
                ..Things3D::default()
            },
        )
    };
    let bad = |what| Err(WriteError::Invalid(what));
    assert_eq!(case(ch, d, edge), Ok(()));
    let nowhere = [f32::NAN, 0.0, 0.0];
    assert_eq!(
        case(
            ch,
            d,
            TrailEdge {
                to: nowhere,
                ..edge
            }
        ),
        bad("trail")
    );
    assert_eq!(
        case(ch, d, TrailEdge { flags: 4, ..edge }),
        bad("trail flags")
    );
    assert_eq!(case(ch, Draw3D { glow: -1.0, ..d }, edge), bad("glow"));
    let high = Scene3DHeader {
        wet_height: f32::INFINITY,
        ..ch
    };
    assert_eq!(case(high, d, edge), bad("wet ground"));
}
