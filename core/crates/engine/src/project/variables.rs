//! The variables that a project declares, and the check that a name in a text
//! is one of them.

use super::*;
use crate::vars::{self, Declared, Keep, MAX_DECLARED, MAX_VAR_NUMS, Var, VarDecl, VarKind};

const MAX_WORDS: usize = 64;

pub(super) fn load(v: &Value) -> R<Declared> {
    let path = "/variables";
    let list = array(v, path)?;
    if list.len() > MAX_DECLARED {
        return fail(
            path,
            format!("must NOT have more than {MAX_DECLARED} items"),
        );
    }
    let mut vars = Vec::with_capacity(list.len());
    let mut families = Vec::new();
    for (i, item) in list.iter().enumerate() {
        let o = Obj::new(item, &format!("{path}/{i}"))?;
        o.allow(&[
            "id", "begins", "type", "start", "min", "max", "keep", "group", "label",
        ])?;
        let family = o.get("begins").is_some();
        if family == o.get("id").is_some() {
            return fail(
                &o.path,
                "must have either an \"id\" or, for a family of names, \"begins\"",
            );
        }
        let d = declaration(&o, family)?;
        if family {
            families.push((d, i));
        } else {
            vars.push((d, i));
        }
    }
    Ok(Declared::new(
        once(vars, "id", "variable")?,
        once(families, "begins", "family of variables")?,
    ))
}

fn declaration(o: &Obj, family: bool) -> R<VarDecl> {
    let key = if family { "begins" } else { "id" };
    let name = match o.req(key)? {
        // The family of all names.
        Value::String(s) if family && s.is_empty() => "",
        v => string(v, &o.at(key), if family { 31 } else { 32 })?,
    };
    if !(name.is_empty() || vars::key_ok(name)) {
        return fail(
            &o.at(key),
            "variable names match ^[A-Za-z_][A-Za-z0-9_]{0,31}$ and cannot be tick or scene",
        );
    }
    let word = string(o.req("type")?, &o.at("type"), 16)?;
    let Some((_, kind)) = VarKind::NAMES.iter().find(|(n, _)| *n == word) else {
        return fail(
            &o.at("type"),
            "must be one of \"any\", \"int\", \"number\", \"bool\", \"text\", \"list\"",
        );
    };
    let kind = *kind;
    for key in ["group", "label"] {
        if let Some(v) = o.get(key) {
            string(v, &o.at(key), MAX_WORDS)?;
        }
    }
    let limit = |key: &str, otherwise: f64| -> R<f64> {
        let Some(v) = o.get(key) else {
            return Ok(otherwise);
        };
        if !matches!(kind, VarKind::Int | VarKind::Number) {
            return fail(&o.at(key), "is only for a number (\"int\" or \"number\")");
        }
        let n = f64::from(float(v, &o.at(key), -BIG, BIG)?);
        if !kind.holds(&Var::Num(n)) {
            return fail(&o.at(key), "must be a whole number");
        }
        Ok(n)
    };
    let (min, max) = (limit("min", f64::MIN)?, limit("max", f64::MAX)?);
    if min > max {
        return fail(&o.at("min"), "must not be greater than \"max\"");
    }
    let start = match o.get("start") {
        None => None,
        Some(_) if family => {
            return fail(&o.at("start"), "a family of names has no start");
        }
        Some(v) => Some(start(v, &o.at("start"), kind, min, max)?),
    };
    let keep = match o.get("keep") {
        None => Keep::default(),
        Some(v) => {
            let word = string(v, &o.at("keep"), 16)?;
            let Some((_, keep)) = Keep::NAMES.iter().find(|(n, _)| *n == word) else {
                return fail(
                    &o.at("keep"),
                    "must be one of \"saved\", \"always\", \"never\"",
                );
            };
            *keep
        }
    };
    Ok(VarDecl {
        name: name.to_string(),
        kind,
        start,
        min,
        max,
        keep,
    })
}

fn start(v: &Value, path: &str, kind: VarKind, min: f64, max: f64) -> R<Var> {
    let value = match v {
        Value::Array(items) => {
            if items.len() > MAX_VAR_NUMS {
                return fail(
                    path,
                    format!("must NOT have more than {MAX_VAR_NUMS} items"),
                );
            }
            let mut nums = Vec::with_capacity(items.len());
            for (i, n) in items.iter().enumerate() {
                nums.push(f64::from(float(n, &format!("{path}/{i}"), -BIG, BIG)?));
            }
            Var::Nums(nums)
        }
        v => story::value_of(v, path)?,
    };
    if !kind.holds(&value) {
        return fail(path, "does not fit the type of the variable");
    }
    if let Var::Num(n) = value
        && !(min..=max).contains(&n)
    {
        return fail(path, "must be between \"min\" and \"max\"");
    }
    Ok(value)
}

/// Sorts declarations by name and refuses one that is there twice.
fn once(mut list: Vec<(VarDecl, usize)>, key: &str, what: &str) -> R<Vec<VarDecl>> {
    sort::sort_by(&mut list, |(a, i), (b, j)| (&a.name, i) < (&b.name, j));
    // Report the repeat that comes first in the file.
    let again = list
        .windows(2)
        .filter(|w| w[0].0.name == w[1].0.name)
        .map(|w| (w[1].1, &w[1].0.name))
        .min();
    if let Some((i, name)) = again {
        return fail(
            &format!("/variables/{i}/{key}"),
            format!("{what} \"{name}\" is declared twice"),
        );
    }
    Ok(list.into_iter().map(|(d, _)| d).collect())
}

/// Every variable that a text names must be declared. What stands in braces and
/// is no name is only text.
pub(super) fn check_text(p: &Project, text: &str, path: &str) -> R<()> {
    let Some(declared) = &p.variables else {
        return Ok(());
    };
    for part in text.split('{').skip(1) {
        let Some((inner, _)) = part.split_once('}') else {
            continue;
        };
        let name = inner.split_once(':').map_or(inner, |(name, _)| name);
        if vars::key_ok(name) && declared.exact(name).is_none() {
            return undeclared(path, name);
        }
    }
    Ok(())
}

pub(super) fn undeclared<T>(path: &str, name: &str) -> R<T> {
    fail(path, format!("variable \"{name}\" is not declared"))
}
