//! Text: letters from a sheet that says which characters its frames show.
//!
//! A text is laid out each time it is drawn, from whole pixels only: lines
//! end where the text has a line break, or before the word that would go
//! beyond the width. The entity's transform moves, turns and scales the
//! result as one picture. `{name}` in a text stands for the game variable of
//! that name, so a score needs no script that writes it.
//!
//! Letters can appear one after the other. The lines are always those of the
//! whole text, so no word jumps to the next line while it is written.

use crate::components::{AssetHandle, Space};
use crate::vars::{Var, Vars};
use alloc::rc::Rc;
use alloc::string::String;
use alloc::vec::Vec;

/// Most characters of a text.
pub const MAX_TEXT: usize = 2000;
/// Most characters of a font.
pub const MAX_CHARS: usize = 1024;
/// Where a text with its variables put in is cut off, in bytes.
const MAX_SHOWN: usize = 4 * MAX_TEXT;
/// Most digits that `{name:digits}` fills up with zeros.
const MAX_DIGITS: usize = 20;

/// Letters without their accents, for U+00C0 to U+00FF.
const PLAIN: &[u8; 64] = b"AAAAAAACEEEEIIIIDNOOOOOxOUUUUYTsaaaaaaaceeeeiiiidnooooo/ouuuuyty";

/// A character that says the same with simpler letters.
fn plainer(c: char) -> char {
    match c {
        '\u{c0}'..='\u{ff}' => char::from(PLAIN[(c as usize - 0xc0) & 63]),
        '\u{2018}' | '\u{2019}' | '\u{b4}' => '\'',
        '\u{201c}' | '\u{201d}' | '\u{201e}' | '\u{ab}' | '\u{bb}' => '"',
        '\u{2013}' | '\u{2014}' | '\u{2212}' => '-',
        '\u{2026}' => '.',
        _ => c,
    }
}

fn other_case(c: char) -> char {
    if c.is_ascii_lowercase() {
        c.to_ascii_uppercase()
    } else {
        c.to_ascii_lowercase()
    }
}

/// The characters of a sheet: frame `i` shows the `i`-th character.
#[derive(Clone, Debug, PartialEq)]
pub struct Font {
    /// Character, frame and width in pixels, sorted by character.
    glyphs: Vec<(char, u16, u16)>,
    /// Pixels between two characters.
    spacing: i16,
    /// Pixels from the top of a line to the top of the next one.
    line: u16,
    /// Width of a space, and of a character that the font cannot show.
    space: u16,
    /// Pixels that the shadow of a letter lies to the right and below.
    pub shadow: u16,
}

impl Font {
    /// `glyphs` are the characters with the widths of their frames, in frame
    /// order. `None` when a character is there twice.
    pub fn new(glyphs: impl Iterator<Item = (char, u16)>, spacing: i16, line: u16) -> Option<Font> {
        let mut list: Vec<(char, u16, u16)> = glyphs
            .enumerate()
            .map(|(i, (c, w))| (c, u16::try_from(i).unwrap_or(u16::MAX), w))
            .collect();
        // Heap sort is not stable; the frame numbers make every item different.
        crate::sort::sort(&mut list);
        if list.windows(2).any(|w| w[0].0 == w[1].0) {
            return None;
        }
        let space = match list.binary_search_by(|g| g.0.cmp(&' ')) {
            Ok(i) => list[i].2,
            Err(_) => list.iter().map(|g| g.2).max().unwrap_or(2).div_ceil(2),
        };
        Some(Font {
            glyphs: list,
            spacing,
            line,
            space,
            shadow: 1,
        })
    }

    pub fn line_height(&self) -> i32 {
        i32::from(self.line)
    }

    pub fn spacing(&self) -> i32 {
        i32::from(self.spacing)
    }

    fn find(&self, c: char) -> Option<(u16, u16)> {
        self.glyphs
            .binary_search_by(|g| g.0.cmp(&c))
            .ok()
            .map(|i| (self.glyphs[i].1, self.glyphs[i].2))
    }

    /// The frame of a character and its width. A character that the sheet
    /// does not have is shown without its accent or in the other case, or
    /// else as a question mark. Spaces have a width and no frame.
    pub fn glyph(&self, c: char) -> (Option<u32>, i32) {
        if c.is_whitespace() {
            return (None, i32::from(self.space));
        }
        let plain = plainer(c);
        for t in [c, plain, other_case(c), other_case(plain), '?'] {
            if let Some((frame, width)) = self.find(t) {
                return (Some(u32::from(frame)), i32::from(width));
            }
        }
        (None, i32::from(self.space))
    }

    /// Works out the lines of `text`, at most `limit` pixels wide (0: as wide
    /// as they are). Returns how many characters the text has.
    pub fn lay_out(&self, text: &str, limit: u16, lines: &mut Vec<Line>) -> u32 {
        lines.clear();
        let limit = i32::from(limit);
        let spacing = i32::from(self.spacing);
        let mut line = Line::at(0, 0);
        // Where the next character goes.
        let mut pen = 0;
        // The last place where this line may end: the line up to there, and
        // where the next one would start.
        let mut stop: Option<Stop> = None;
        let mut n = 0;
        for (i, c) in text.char_indices() {
            let next = i + c.len_utf8();
            if c == '\n' {
                lines.push(line);
                line = Line::at(next, n + 1);
                pen = 0;
                stop = None;
            } else if c.is_whitespace() {
                pen += self.glyph(c).1 + spacing;
                if line.to > line.from {
                    stop = Some(Stop {
                        line,
                        next: Line::at(next, n + 1),
                        pen,
                    });
                }
            } else {
                let width = self.glyph(c).1;
                while limit > 0 && pen + width > limit && line.to > line.from {
                    if let Some(s) = stop.take() {
                        // The word goes to the next line, with its letters so far.
                        lines.push(s.line);
                        let to = line.to.max(s.next.from);
                        line = Line {
                            to,
                            width: if to > s.next.from {
                                line.width - s.pen
                            } else {
                                0
                            },
                            ..s.next
                        };
                        pen -= s.pen;
                    } else {
                        // A word that is wider than a line is cut.
                        lines.push(line);
                        line = Line::at(i, n);
                        pen = 0;
                    }
                }
                line.to = next;
                line.width = pen + width;
                pen += width + spacing;
            }
            n += 1;
        }
        lines.push(line);
        n
    }
}

/// One line of a laid out text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Line {
    /// The bytes of the text that are seen on this line.
    pub from: usize,
    pub to: usize,
    /// How many characters of the text come before it.
    pub before: u32,
    /// Pixels from the start of its first character to the end of its last one.
    pub width: i32,
}

impl Line {
    fn at(from: usize, before: u32) -> Line {
        Line {
            from,
            to: from,
            before,
            width: 0,
        }
    }
}

struct Stop {
    line: Line,
    next: Line,
    pen: i32,
}

/// On which side of the entity's position a text is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Align {
    /// It starts there (for lines: they begin there; for the text: its top is there).
    Start,
    Middle,
    End,
}

impl Align {
    /// Where something of this size starts.
    fn offset(self, size: i32) -> i32 {
        match self {
            Align::Start => 0,
            Align::Middle => -size.div_euclid(2),
            Align::End => -size,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Text2D {
    pub atlas: AssetHandle,
    pub text: Rc<str>,
    /// Pixels after which a line ends; 0 for lines that end only where the text says so.
    pub width: u16,
    pub align: Align,
    pub valign: Align,
    pub layer: i16,
    pub order: i16,
    pub tint: u32,
    /// The colour of a second picture of the letters, a pixel to the right and
    /// below, or as far as the font says; nothing when it is clear.
    pub shadow: u32,
    pub space: Space,
    pub visible: bool,
    /// Letters for each second; 0 shows all of them at once.
    pub speed: f32,
    /// Steps since the text began.
    pub age: u32,
}

impl Text2D {
    /// How many of `count` letters are to be seen, in a game with this many
    /// steps a second.
    pub fn shown(&self, count: u32, step_hz: u32) -> u32 {
        self.shown_at(self.age, count, step_hz)
    }

    /// The same for the step in which it is `age` steps old.
    pub(crate) fn shown_at(&self, age: u32, count: u32, step_hz: u32) -> u32 {
        if self.speed <= 0.0 || age == u32::MAX {
            return count;
        }
        let n = f64::from(age) * f64::from(self.speed) / f64::from(step_hz.max(1));
        if n >= f64::from(count) {
            count
        } else {
            n as u32
        }
    }

    /// Where a line starts, from the entity's position.
    pub fn place(&self, font: &Font, lines: &[Line], index: usize) -> (i32, i32) {
        let height = font.line_height();
        let all = i32::try_from(lines.len()).unwrap_or(i32::MAX);
        (
            self.align.offset(lines.get(index).map_or(0, |l| l.width)),
            self.valign.offset(all.saturating_mul(height)) + index as i32 * height,
        )
    }

    /// The rectangle around the text, from the entity's position: min x, min
    /// y, max x, max y. All of it, whatever is shown so far.
    pub fn frame(&self, font: &Font, lines: &[Line]) -> [i32; 4] {
        let wide = lines.iter().map(|l| l.width).max().unwrap_or(0);
        let high = i32::try_from(lines.len()).unwrap_or(i32::MAX);
        let high = high.saturating_mul(font.line_height());
        let (x, y) = (self.align.offset(wide), self.valign.offset(high));
        [x, y, x + wide, y + high]
    }
}

/// Writes `text` into `out` with the values of the game variables that it
/// names: `{score}`, or `{score:5}` for a number that is filled up with zeros
/// to five digits. A name that no variable has stays as it is.
pub fn expand(text: &str, vars: &Vars, out: &mut String) {
    out.clear();
    let mut rest = text;
    while let Some(i) = rest.find('{') {
        out.push_str(&rest[..i]);
        let after = &rest[i + 1..];
        let end = after.find('}');
        let inner = end.map_or("", |e| &after[..e]);
        let (name, digits) = match inner.split_once(':') {
            Some((name, d)) => (name, d.parse::<usize>().ok()),
            None => (inner, Some(0)),
        };
        match (vars.get(name), digits, end) {
            (Some(v), Some(digits), Some(end)) => {
                write_value(v, digits.min(MAX_DIGITS), out);
                rest = &after[end + 1..];
            }
            _ => {
                out.push('{');
                rest = after;
            }
        }
        if out.len() > MAX_SHOWN {
            return;
        }
    }
    out.push_str(rest);
}

fn write_value(v: &Var, digits: usize, out: &mut String) {
    match v {
        Var::Text(t) => out.push_str(t),
        Var::Num(n) => {
            let mut number = String::new();
            crate::json::write_f64(&mut number, *n);
            let plain = number.strip_prefix('-').unwrap_or(&number);
            if plain.len() < number.len() {
                out.push('-');
            }
            for _ in plain.len()..digits {
                out.push('0');
            }
            out.push_str(plain);
        }
        v => Vars::write_json(v, out),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::string::ToString;
    use alloc::vec;

    /// Every letter is 4 wide with 1 between them; `i` is 1 wide, a space 3.
    fn font() -> Font {
        let chars = "abcdefghijklmnopqrstuvwxyz ?";
        Font::new(
            chars.chars().map(|c| match c {
                'i' => (c, 1),
                ' ' => (c, 3),
                _ => (c, 4),
            }),
            1,
            10,
        )
        .unwrap()
    }

    fn lines(text: &str, width: u16) -> Vec<(&str, u32, i32)> {
        let mut out = Vec::new();
        font().lay_out(text, width, &mut out);
        out.iter()
            .map(|l| (&text[l.from..l.to], l.before, l.width))
            .collect()
    }

    #[test]
    fn lines_end_at_breaks_and_before_words_that_do_not_fit() {
        // a, b: 4 + 1 + 4.
        assert_eq!(lines("ab", 0), [("ab", 0, 9)]);
        assert_eq!(lines("", 0), [("", 0, 0)]);
        assert_eq!(lines("ab\n\nc", 0), [("ab", 0, 9), ("", 3, 0), ("c", 4, 4)]);
        // "ab cd" is 9 + 1 + 3 + 1 + 9 = 23 wide.
        assert_eq!(lines("ab cd", 23), [("ab cd", 0, 23)]);
        assert_eq!(lines("ab cd", 22), [("ab", 0, 9), ("cd", 3, 9)]);
        // Spaces at the end of a line are not seen and do not start the next one.
        assert_eq!(lines("ab   cd  ", 12), [("ab", 0, 9), ("cd", 5, 9)]);
        // A space that is beyond the width does not make a line.
        assert_eq!(lines("ab ", 9), [("ab", 0, 9)]);
        // A word that is wider than the line is cut where the line ends.
        assert_eq!(
            lines("abcde f", 9),
            [("ab", 0, 9), ("cd", 2, 9), ("e", 4, 4), ("f", 6, 4)]
        );
        assert_eq!(
            lines("a bcdef", 9),
            [("a", 0, 4), ("bc", 2, 9), ("de", 4, 9), ("f", 6, 4)]
        );
        // One letter that is wider than the line still has a line of its own.
        assert_eq!(lines("ab", 1), [("a", 0, 4), ("b", 1, 4)]);
        // A text that starts with spaces keeps them.
        assert_eq!(lines("  ab", 0), [("  ab", 0, 17)]);
    }

    #[test]
    fn no_letter_is_lost_whatever_the_width() {
        let text = "the quick brown fox  jumps over\nthe lazy dog  ";
        let whole: String = text.split_whitespace().collect();
        for width in 1..160 {
            let list = lines(text, width);
            let seen: String = list.iter().flat_map(|l| l.0.split_whitespace()).collect();
            assert_eq!(seen, whole, "width {width}");
            for (part, before, wide) in list {
                assert!(wide <= i32::from(width).max(4), "{part:?} at {width}");
                let at = text.char_indices().nth(before as usize).map(|c| c.0);
                assert!(part.is_empty() || text[at.unwrap()..].starts_with(part));
            }
        }
    }

    #[test]
    fn a_missing_character_is_shown_as_a_similar_one() {
        let f = font();
        let frame = |c: char| f.glyph(c).0;
        assert_eq!(frame('a'), Some(0));
        assert_eq!(frame('A'), Some(0), "the other case");
        assert_eq!(frame('\u{e9}'), frame('e'), "é");
        assert_eq!(frame('\u{c7}'), frame('c'), "Ç");
        assert_eq!(frame('\u{ff}'), frame('y'), "ÿ");
        assert_eq!(frame('%'), frame('?'));
        assert_eq!(f.glyph(' '), (None, 3));
        assert_eq!(f.glyph('\u{a0}'), (None, 3));
        let digits = Font::new("0123".chars().map(|c| (c, 6)), 0, 8).unwrap();
        assert_eq!(digits.glyph('x'), (None, 3), "half a digit");
        assert!(Font::new("aba".chars().map(|c| (c, 6)), 0, 8).is_none());
        assert_eq!(PLAIN[0xd7 - 0xc0], b'x');
        assert_eq!(PLAIN[0xf7 - 0xc0], b'/');
    }

    #[test]
    fn variables_stand_for_their_names() {
        let mut vars = Vars::default();
        vars.set("score", Var::Num(42.0)).unwrap();
        vars.set("time", Var::Num(-1.5)).unwrap();
        vars.set("who", Var::Text("Ana".to_string())).unwrap();
        vars.set("won", Var::Bool(true)).unwrap();
        vars.set("at", Var::Nums(vec![1.0, 2.0])).unwrap();
        let shown = |text: &str| {
            let mut out = String::from("old");
            expand(text, &vars, &mut out);
            out
        };
        assert_eq!(shown("Score {score}!"), "Score 42!");
        assert_eq!(shown("{score:5} {time:5} {score:1}"), "00042 -001.5 42");
        assert_eq!(shown("{who} {won} {at}"), "Ana true [1,2]");
        assert_eq!(shown("{none} {score {who}"), "{none} {score Ana");
        assert_eq!(shown("{score:x} {"), "{score:x} {");
        assert_eq!(shown("{score:99}").len(), MAX_DIGITS);
        // A text of names cannot grow without an end.
        vars.set("long", Var::Text("x".repeat(128))).unwrap();
        let mut out = String::new();
        expand(&"{long}".repeat(300), &vars, &mut out);
        assert!(out.len() <= MAX_SHOWN + 128);
    }

    #[test]
    fn letters_appear_one_after_the_other() {
        let mut t = Text2D {
            atlas: 1,
            text: "abc".into(),
            width: 0,
            align: Align::Start,
            valign: Align::Start,
            layer: 0,
            order: 0,
            tint: 0,
            shadow: 0,
            space: Space::Screen,
            visible: true,
            speed: 0.0,
            age: 0,
        };
        assert_eq!(t.shown(3, 60), 3);
        t.speed = 20.0;
        assert_eq!(t.shown(3, 60), 0);
        t.age = 3;
        assert_eq!(t.shown(3, 60), 1);
        t.age = 9;
        assert_eq!(t.shown(3, 60), 3);
        t.age = u32::MAX;
        assert_eq!(t.shown(2000, 60), 2000);

        // Whole pixels, also in the middle of an odd width.
        let f = font();
        let mut l = Vec::new();
        f.lay_out("ab\nc", 0, &mut l);
        assert_eq!(t.place(&f, &l, 1), (0, 10));
        assert_eq!(t.frame(&f, &l), [0, 0, 9, 20]);
        t.align = Align::Middle;
        t.valign = Align::End;
        assert_eq!(t.place(&f, &l, 0), (-4, -20));
        assert_eq!(t.place(&f, &l, 1), (-2, -10));
        assert_eq!(t.frame(&f, &l), [-4, -20, 5, 0]);
        t.align = Align::End;
        assert_eq!(t.place(&f, &l, 0), (-9, -20));
    }
}
