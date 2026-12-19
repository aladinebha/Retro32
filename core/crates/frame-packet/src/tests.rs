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
    };
    let draw = Draw3D {
        mesh_id: 3,
        texture_id: 9,
        model,
        tint: rgba(255, 255, 255, 255),
        flags: 0,
    };
    (header, [draw])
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
                &draws,
            )
            .unwrap(),
        "hybrid" => {
            w.scene_3d(
                PassDesc::new(PassKind::Scene3D)
                    .clear(rgba(40, 30, 60, 255))
                    .clear_depth(),
                &ch,
                &draws,
            )
            .unwrap();
            w.sprites_2d(PassDesc::new(PassKind::Sprites2D), &sh, &sprites)
                .unwrap();
        }
        _ => unreachable!(),
    }
    let frame = if name == "empty" { 0 } else { 42 };
    w.finish(frame, 0, 1).unwrap().to_vec()
}

fn vectors_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../protocol/test-vectors")
}

const NAMES: [&str; 4] = ["empty", "sprites-2d", "scene-3d", "hybrid"];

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
    w.scene_3d(PassDesc::new(PassKind::Scene3D), &ch, &draws)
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
        Err(WriteError::Invalid("pass viewport (reserved in 1.x)"))
    );

    let scene_case = |w: &mut PacketWriter, h: Scene3DHeader, d: Draw3D| {
        w.begin();
        w.scene_3d(PassDesc::new(PassKind::Scene3D), &h, &[d])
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
