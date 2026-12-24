//! A small, strict JSON parser (RFC 8259) for project files.
//!
//! Object keys keep their order, duplicate keys are rejected, nesting is
//! limited, numbers must be finite and the input must be valid UTF-8.

use crate::sort;
use alloc::string::String;
use alloc::vec::Vec;

/// Deepest nesting of arrays and objects accepted.
pub const MAX_DEPTH: usize = 64;

/// Most values in one text: every number, string, literal, array and object
/// counts one. The text limit alone would not bound the memory: `[0,0,0]`
/// needs two bytes for each value in the file and sixteen in memory.
pub const MAX_VALUES: usize = 2_100_000;

/// Objects with more keys than this are checked for duplicates by sorting
/// once they are complete, instead of by a scan per key, so a hostile object
/// with many keys parses in O(n log n). Either way the error points at the
/// first key, in file order, that repeats an earlier key of the same object;
/// for a large object it is reported when the object closes, so an error
/// later inside that object can be reported instead.
const LINEAR_KEY_CHECK: usize = 16;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<Value>),
    Object(Vec<(String, Value)>),
}

impl Value {
    pub fn get(&self, key: &str) -> Option<&Value> {
        match self {
            Value::Object(m) => m.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn type_name(&self) -> &'static str {
        match self {
            Value::Null => "null",
            Value::Bool(_) => "boolean",
            Value::Number(_) => "number",
            Value::String(_) => "string",
            Value::Array(_) => "array",
            Value::Object(_) => "object",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JsonError {
    /// Byte offset where parsing stopped.
    pub offset: usize,
    pub message: &'static str,
}

/// Appends `s` to `out` as a JSON string literal.
pub fn write_string(out: &mut String, s: &str) {
    use core::fmt::Write;
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// Appends a number; non-finite values (not valid JSON) become `null`.
pub fn write_f64(out: &mut String, v: f64) {
    use core::fmt::Write;
    if v.is_finite() {
        let _ = write!(out, "{v}");
    } else {
        out.push_str("null");
    }
}

/// Appends `v` as compact JSON, keeping object key order.
pub fn write_value(out: &mut String, v: &Value) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => write_f64(out, *n),
        Value::String(s) => write_string(out, s),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_value(out, item);
            }
            out.push(']');
        }
        Value::Object(entries) => {
            out.push('{');
            for (i, (k, item)) in entries.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_string(out, k);
                out.push(':');
                write_value(out, item);
            }
            out.push('}');
        }
    }
}

pub fn parse(input: &[u8]) -> Result<Value, JsonError> {
    if core::str::from_utf8(input).is_err() {
        return Err(JsonError {
            offset: 0,
            message: "input is not valid UTF-8",
        });
    }
    let mut p = Parser {
        s: input,
        i: 0,
        values: 0,
    };
    p.ws();
    let v = p.value(0)?;
    p.ws();
    if p.i != p.s.len() {
        return p.err("unexpected characters after the value");
    }
    Ok(v)
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
    values: usize,
}

impl Parser<'_> {
    fn err<T>(&self, message: &'static str) -> Result<T, JsonError> {
        Err(JsonError {
            offset: self.i,
            message,
        })
    }

    fn peek(&self) -> Option<u8> {
        self.s.get(self.i).copied()
    }

    fn ws(&mut self) {
        while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.peek() {
            self.i += 1;
        }
    }

    fn literal(&mut self, word: &[u8], v: Value) -> Result<Value, JsonError> {
        if self.s.get(self.i..self.i + word.len()) == Some(word) {
            self.i += word.len();
            Ok(v)
        } else {
            self.err("invalid literal")
        }
    }

    fn value(&mut self, depth: usize) -> Result<Value, JsonError> {
        self.values += 1;
        if self.values > MAX_VALUES {
            return self.err("there are more than 2100000 values");
        }
        match self.peek() {
            None => self.err("unexpected end of input"),
            Some(b'{') => self.object(depth + 1),
            Some(b'[') => self.array(depth + 1),
            Some(b'"') => Ok(Value::String(self.string()?)),
            Some(b't') => self.literal(b"true", Value::Bool(true)),
            Some(b'f') => self.literal(b"false", Value::Bool(false)),
            Some(b'n') => self.literal(b"null", Value::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(_) => self.err("unexpected character"),
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, JsonError> {
        if depth > MAX_DEPTH {
            return self.err("nesting is too deep");
        }
        self.i += 1;
        let mut out: Vec<(String, Value)> = Vec::new();
        let mut key_offsets: Vec<usize> = Vec::new();
        self.ws();
        if self.peek() == Some(b'}') {
            self.i += 1;
            return Ok(Value::Object(out));
        }
        loop {
            self.ws();
            if self.peek() != Some(b'"') {
                return self.err("expected a string key");
            }
            let key_at = self.i;
            let key = self.string()?;
            if out.len() < LINEAR_KEY_CHECK && out.iter().any(|(k, _)| *k == key) {
                return Err(JsonError {
                    offset: key_at,
                    message: "duplicate key",
                });
            }
            key_offsets.push(key_at);
            self.ws();
            if self.peek() != Some(b':') {
                return self.err("expected ':'");
            }
            self.i += 1;
            self.ws();
            let v = self.value(depth)?;
            out.push((key, v));
            self.ws();
            match self.peek() {
                Some(b',') => self.i += 1,
                Some(b'}') => {
                    self.i += 1;
                    if out.len() > LINEAR_KEY_CHECK
                        && let Some(at) = first_repeat(&out, &key_offsets)
                    {
                        return Err(JsonError {
                            offset: at,
                            message: "duplicate key",
                        });
                    }
                    // Most objects and lists are short, and a list that grows
                    // takes room for four at once.
                    out.shrink_to_fit();
                    return Ok(Value::Object(out));
                }
                _ => return self.err("expected ',' or '}'"),
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, JsonError> {
        if depth > MAX_DEPTH {
            return self.err("nesting is too deep");
        }
        self.i += 1;
        let mut out = Vec::new();
        self.ws();
        if self.peek() == Some(b']') {
            self.i += 1;
            return Ok(Value::Array(out));
        }
        loop {
            self.ws();
            out.push(self.value(depth)?);
            self.ws();
            match self.peek() {
                Some(b',') => self.i += 1,
                Some(b']') => {
                    self.i += 1;
                    out.shrink_to_fit();
                    return Ok(Value::Array(out));
                }
                _ => return self.err("expected ',' or ']'"),
            }
        }
    }

    fn hex4(&mut self) -> Result<u32, JsonError> {
        let mut v = 0u32;
        for _ in 0..4 {
            let d = match self.peek() {
                Some(c @ b'0'..=b'9') => c - b'0',
                Some(c @ b'a'..=b'f') => c - b'a' + 10,
                Some(c @ b'A'..=b'F') => c - b'A' + 10,
                _ => return self.err("invalid \\u escape"),
            };
            v = v * 16 + u32::from(d);
            self.i += 1;
        }
        Ok(v)
    }

    fn string(&mut self) -> Result<String, JsonError> {
        self.i += 1; // opening quote
        let mut out = String::new();
        loop {
            let start = self.i;
            while let Some(c) = self.peek() {
                if c == b'"' || c == b'\\' || c < 0x20 {
                    break;
                }
                self.i += 1;
            }
            // The whole input is valid UTF-8 and the run ends at an ASCII byte.
            match core::str::from_utf8(&self.s[start..self.i]) {
                Ok(run) => out.push_str(run),
                Err(_) => return self.err("invalid UTF-8"),
            }
            match self.peek() {
                None => return self.err("unterminated string"),
                Some(b'"') => {
                    self.i += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.i += 1;
                    let c = match self.peek() {
                        Some(b'"') => '"',
                        Some(b'\\') => '\\',
                        Some(b'/') => '/',
                        Some(b'b') => '\u{8}',
                        Some(b'f') => '\u{c}',
                        Some(b'n') => '\n',
                        Some(b'r') => '\r',
                        Some(b't') => '\t',
                        Some(b'u') => {
                            self.i += 1;
                            let hi = self.hex4()?;
                            let cp = if (0xD800..0xDC00).contains(&hi) {
                                if self.s.get(self.i..self.i + 2) != Some(b"\\u") {
                                    return self.err("unpaired surrogate");
                                }
                                self.i += 2;
                                let lo = self.hex4()?;
                                if !(0xDC00..0xE000).contains(&lo) {
                                    return self.err("unpaired surrogate");
                                }
                                0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00)
                            } else if (0xDC00..0xE000).contains(&hi) {
                                return self.err("unpaired surrogate");
                            } else {
                                hi
                            };
                            match char::from_u32(cp) {
                                Some(c) => {
                                    out.push(c);
                                    continue;
                                }
                                None => return self.err("invalid \\u escape"),
                            }
                        }
                        _ => return self.err("invalid escape"),
                    };
                    self.i += 1;
                    out.push(c);
                }
                Some(_) => return self.err("control character in string"),
            }
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while let Some(b'0'..=b'9') = self.peek() {
            self.i += 1;
        }
        self.i - start
    }

    fn number(&mut self) -> Result<Value, JsonError> {
        let start = self.i;
        if self.peek() == Some(b'-') {
            self.i += 1;
        }
        match self.peek() {
            Some(b'0') => {
                self.i += 1;
                if let Some(b'0'..=b'9') = self.peek() {
                    return self.err("leading zeros are not allowed");
                }
            }
            Some(b'1'..=b'9') => {
                self.digits();
            }
            _ => return self.err("invalid number"),
        }
        if self.peek() == Some(b'.') {
            self.i += 1;
            if self.digits() == 0 {
                return self.err("invalid number");
            }
        }
        if let Some(b'e' | b'E') = self.peek() {
            self.i += 1;
            if let Some(b'+' | b'-') = self.peek() {
                self.i += 1;
            }
            if self.digits() == 0 {
                return self.err("invalid number");
            }
        }
        let text = match core::str::from_utf8(&self.s[start..self.i]) {
            Ok(t) => t,
            Err(_) => return self.err("invalid number"),
        };
        match text.parse::<f64>() {
            Ok(v) if v.is_finite() => Ok(Value::Number(v)),
            _ => Err(JsonError {
                offset: start,
                message: "number out of range",
            }),
        }
    }
}

/// Offset of the first key, in file order, that repeats an earlier key.
fn first_repeat(entries: &[(String, Value)], offsets: &[usize]) -> Option<usize> {
    let mut order: Vec<usize> = (0..entries.len()).collect();
    sort::sort_by(&mut order, |&a, &b| {
        (entries[a].0.as_str(), a) < (entries[b].0.as_str(), b)
    });
    order
        .windows(2)
        .filter(|w| entries[w[0]].0 == entries[w[1]].0)
        .map(|w| w[1])
        .min()
        .map(|i| offsets[i])
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::string::ToString;
    use alloc::vec;

    fn ok(s: &str) -> Value {
        match parse(s.as_bytes()) {
            Ok(v) => v,
            Err(e) => panic!("{s:?} failed: {e:?}"),
        }
    }

    #[test]
    fn parses_values_in_order() {
        let v = ok(
            r#" { "b": [1, -2.5e2, 0.125], "a": {"x": true, "y": null}, "s": "h\u00e9\n\ud83d\ude00" } "#,
        );
        let Value::Object(m) = &v else {
            panic!("not an object")
        };
        let keys: Vec<&str> = m.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(keys, ["b", "a", "s"]);
        assert_eq!(
            v.get("b"),
            Some(&Value::Array(vec![
                Value::Number(1.0),
                Value::Number(-250.0),
                Value::Number(0.125)
            ]))
        );
        assert_eq!(
            v.get("s"),
            Some(&Value::String("h\u{e9}\n\u{1F600}".to_string()))
        );
        assert_eq!(ok("[]"), Value::Array(vec![]));
        assert_eq!(ok("{}"), Value::Object(vec![]));
        assert_eq!(ok("0"), Value::Number(0.0));
        assert_eq!(ok("-0.0e+0"), Value::Number(-0.0));
    }

    #[test]
    fn rejects_invalid_json() {
        let cases: &[(&[u8], &str)] = &[
            (b"", "unexpected end of input"),
            (b"{\"a\":1,}", "expected a string key"),
            (b"[1,]", "unexpected character"),
            (b"{\"a\":1 \"b\":2}", "expected ',' or '}'"),
            (b"{\"a\":1,\"a\":2}", "duplicate key"),
            (b"01", "leading zeros are not allowed"),
            (b"1.", "invalid number"),
            (b"1e", "invalid number"),
            (b"-", "invalid number"),
            (b"1e999", "number out of range"),
            (b"NaN", "unexpected character"),
            (b"\"abc", "unterminated string"),
            (b"\"a\tb\"", "control character in string"),
            (b"\"\\x\"", "invalid escape"),
            (b"\"\\ud800\"", "unpaired surrogate"),
            (b"\"\\udc00\"", "unpaired surrogate"),
            (b"\"\\u12g4\"", "invalid \\u escape"),
            (b"tru", "invalid literal"),
            (b"1 2", "unexpected characters after the value"),
            (b"\"\xff\"", "input is not valid UTF-8"),
            (b"// comment\n1", "unexpected character"),
        ];
        for (src, msg) in cases {
            match parse(src) {
                Ok(v) => panic!("{:?} parsed as {v:?}", core::str::from_utf8(src)),
                Err(e) => assert_eq!(e.message, *msg, "{:?}", core::str::from_utf8(src)),
            }
        }
    }

    #[test]
    fn duplicate_keys_point_at_the_first_repeat_in_file_order() {
        let object = |n: usize, extra: &[&str]| {
            let mut keys: Vec<String> = (0..n).map(|i| alloc::format!("\"k{i:02}\"")).collect();
            keys.extend(extra.iter().map(|k| alloc::format!("\"{k}\"")));
            let body: Vec<String> = keys.iter().map(|k| alloc::format!("{k}:0")).collect();
            alloc::format!("{{{}}}", body.join(","))
        };
        // Small and large objects; in the large one the repeat of the later
        // key comes first, so the answer is not the smallest repeated key.
        for (n, extra, repeat) in [
            (3, ["k02", "k00"], "\"k02\":0,\"k00\""),
            (40, ["k39", "k00"], "\"k39\":0,\"k00\""),
        ] {
            let text = object(n, &extra);
            let expected = text.rfind(repeat).unwrap_or_default();
            let err = parse(text.as_bytes()).err();
            assert_eq!(
                err.map(|e| (e.offset, e.message)),
                Some((expected, "duplicate key")),
                "{text}"
            );
        }
        assert!(parse(object(40, &[]).as_bytes()).is_ok());
    }

    #[test]
    fn limits_the_number_of_values() {
        let list = |n: usize| String::from("[") + &"0,".repeat(n - 1) + "0]";
        // The list itself is a value too.
        assert!(parse(list(MAX_VALUES - 1).as_bytes()).is_ok());
        assert_eq!(
            parse(list(MAX_VALUES).as_bytes()).map_err(|e| e.message),
            Err("there are more than 2100000 values")
        );
    }

    #[test]
    fn limits_nesting() {
        let deep_ok: String = "[".repeat(MAX_DEPTH) + &"]".repeat(MAX_DEPTH);
        assert!(parse(deep_ok.as_bytes()).is_ok());
        let too_deep: String = "[".repeat(MAX_DEPTH + 1) + &"]".repeat(MAX_DEPTH + 1);
        assert_eq!(
            parse(too_deep.as_bytes()).map_err(|e| e.message),
            Err("nesting is too deep")
        );
    }
}
