//! What a scene looks like: how fine its picture is, how textures are laid on,
//! how light is worked out, and what is done to the whole picture at the end.
//! Nothing of it changes what happens in the game, so none of it is hashed.
//!
//! A project says how all its scenes look (`settings.render3d` and, over it,
//! `settings.look`), and a scene says what is different there (`look`).

use alloc::vec::Vec;

use retro32_frame_packet::{FinishHeader, PaletteMode, rgba, scene3d_flags};

use crate::math;
use crate::packet::default_style;
use crate::project::Style3D;

/// Pixels on a side of the picture in which the sun looks for shadows.
const SHADOW_SIZE: u16 = 1024;
const SHADOW_STRENGTH: f32 = 0.75;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shadows {
    Off,
    Hard,
    Soft,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Palette {
    /// 2 to 32 colours, or none: then the picture keeps its own.
    pub colors: Vec<u32>,
    pub mode: PaletteMode,
    pub dither: f32,
}

/// What scripts may change while the game runs.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Effects {
    pub glow: f32,
    pub grain: f32,
    pub vignette: f32,
    /// How far the picture has gone into `fade_color`.
    pub fade: f32,
    pub fade_color: u32,
}

impl Default for Effects {
    fn default() -> Effects {
        Effects {
            glow: 0.0,
            grain: 0.0,
            vignette: 0.0,
            fade: 0.0,
            fade_color: rgba(0, 0, 0, 255),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct SceneLook {
    /// The picture is drawn at the size of the window, not in its own pixels.
    pub window: bool,
    /// Lines of the 3D picture; 0 = as many as the project says.
    pub lines: u16,
    pub smooth: bool,
    pub antialias: bool,
    /// Light is worked out for each pixel, not for each corner.
    pub pixel_light: bool,
    pub shadows: Shadows,
    /// How far from the camera shadows reach, in metres.
    pub shadow_distance: f32,
    pub style: Style3D,
    pub palette: Palette,
    pub glow_threshold: f32,
    pub glow_size: f32,
    pub effects: Effects,
}

impl SceneLook {
    /// A project that says nothing but its `render3d` looks as it always did.
    pub fn new(render3d: Option<Style3D>) -> SceneLook {
        SceneLook {
            window: false,
            lines: 0,
            smooth: false,
            antialias: false,
            pixel_light: false,
            shadows: Shadows::Off,
            shadow_distance: 30.0,
            style: render3d.unwrap_or_else(default_style),
            palette: Palette {
                colors: Vec::new(),
                mode: PaletteMode::Brightness,
                dither: 1.0,
            },
            glow_threshold: 0.7,
            glow_size: 0.05,
            effects: Effects::default(),
        }
    }

    /// The same picture without any of the marks of old hardware, or with
    /// those of one kind of it. The size of the picture stays.
    pub(crate) fn preset(name: &str, was: &SceneLook) -> Option<SceneLook> {
        let plain = Style3D {
            vertex_snap: 0.0,
            affine: 0.0,
            color_bits: 0,
            dither: 0,
            dither_strength: 1.0,
            lighting: true,
            fog: true,
            ..was.style
        };
        let base = SceneLook {
            style: plain,
            ..SceneLook::new(None)
        };
        Some(match name {
            "modern" => SceneLook {
                window: true,
                smooth: true,
                antialias: true,
                pixel_light: true,
                shadows: Shadows::Soft,
                ..base
            },
            "ps1" => SceneLook {
                style: Style3D {
                    vertex_snap: 1.0,
                    affine: 1.0,
                    color_bits: 5,
                    dither: 1,
                    ..plain
                },
                ..base
            },
            "game-boy" => SceneLook {
                palette: Palette {
                    colors: Vec::from([
                        rgba(16, 32, 40, 255),
                        rgba(52, 100, 84, 255),
                        rgba(136, 188, 108, 255),
                        rgba(226, 246, 206, 255),
                    ]),
                    dither: 0.5,
                    ..base.palette
                },
                ..base
            },
            _ => return None,
        })
    }

    /// Size in which the 3D scene is drawn when it is not drawn as the window.
    pub(crate) fn size3d(&self, width: u16, height: u16, ratio: f32) -> (u16, u16) {
        if self.lines == 0 || self.window {
            return (width, height);
        }
        let across = math::round(f32::from(self.lines) * ratio);
        (math::clamp(across, 1.0, 4096.0) as u16, self.lines)
    }

    pub(crate) fn scene_flags(&self) -> u32 {
        let mut flags = 0;
        for (on, flag) in [
            (self.style.fog, scene3d_flags::FOG),
            (self.style.lighting, scene3d_flags::LIGHTING),
            (self.pixel_light, scene3d_flags::PIXEL_LIGHT),
            (self.antialias, scene3d_flags::ANTIALIAS),
            (self.shadows == Shadows::Soft, scene3d_flags::SOFT_SHADOW),
        ] {
            if on {
                flags |= flag;
            }
        }
        flags
    }

    /// (how dark, how far, how large its picture is) of the sun's shadow.
    pub(crate) fn shadow(&self) -> (f32, f32, u16) {
        match self.shadows {
            Shadows::Off => (0.0, 0.0, 0),
            _ => (SHADOW_STRENGTH, self.shadow_distance, SHADOW_SIZE),
        }
    }

    /// What light does with the picture; what stands on the screen, the texts
    /// and bars, is drawn after it. None when there is nothing to do.
    pub(crate) fn before_screen(&self, e: &Effects, bars: f32, seed: u32) -> Option<FinishHeader> {
        (e.glow > 0.0 || e.vignette > 0.0 || bars > 0.0).then(|| FinishHeader {
            glow: e.glow,
            glow_threshold: self.glow_threshold,
            glow_size: self.glow_size,
            vignette: e.vignette,
            bars,
            seed,
            ..FinishHeader::default()
        })
    }

    /// What is done to everything at the end: the grain of the film, a fade,
    /// and the colours that there are.
    pub(crate) fn at_the_end(&self, e: &Effects, seed: u32) -> Option<FinishHeader> {
        let wanted = e.grain > 0.0 || e.fade > 0.0 || !self.palette.colors.is_empty();
        wanted.then(|| FinishHeader {
            grain: e.grain,
            fade: e.fade,
            fade_color: e.fade_color,
            seed,
            palette_dither: self.palette.dither,
            palette_mode: self.palette.mode,
            ..FinishHeader::default()
        })
    }
}

/// How the game comes into a scene: the old one goes into a colour, and the
/// new one comes out of it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fade {
    /// For both halves together. 0 = the scene is there at once.
    pub seconds: f32,
    pub color: u32,
}

impl Default for Fade {
    fn default() -> Fade {
        Fade {
            seconds: 0.0,
            color: rgba(0, 0, 0, 255),
        }
    }
}
