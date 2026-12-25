//! The acts, chapters, quests and endings of a project, from JSON.

use super::story::{condition, fits, value_of, variable};
use super::*;
use crate::progress::{MAX_NODES, MAX_REWARDS, Node, Progress, Reward};
use crate::vars::Var;

const ID_EXTRA: &[u8] = b"_-";
const KINDS: [&str; 4] = ["act", "chapter", "quest", "ending"];

/// The names alone, because the conditions of the story ask for them before
/// the scenes are known.
pub(super) fn names(v: &Value) -> R<Progress> {
    let list = array(v, "/progress")?;
    if list.len() > MAX_NODES {
        return fail(
            "/progress",
            format!("must NOT have more than {MAX_NODES} items"),
        );
    }
    let mut out = Progress::default();
    for (i, item) in list.iter().enumerate() {
        let o = Obj::new(item, &format!("/progress/{i}"))?;
        let id = name_id(o.req("id")?, &o.at("id"), ID_EXTRA)?;
        if out.find(id).is_some() {
            return fail(&o.at("id"), format!("progress id \"{id}\" is duplicated"));
        }
        out.ids.push(id.into());
    }
    Ok(out)
}

/// The rest. `p` has everything else by now.
pub(super) fn load(p: &Project, v: &Value) -> R<Vec<Node>> {
    array(v, "/progress")?
        .iter()
        .enumerate()
        .map(|(i, item)| node(p, &Obj::new(item, &format!("/progress/{i}"))?, i))
        .collect()
}

fn node(p: &Project, o: &Obj, i: usize) -> R<Node> {
    o.allow(&[
        "id", "in", "kind", "label", "about", "optional", "needs", "done", "failed", "start",
        "gives",
    ])?;
    let kind = string(o.req("kind")?, &o.at("kind"), 16)?;
    if !KINDS.contains(&kind) {
        return fail(
            &o.at("kind"),
            "must be one of \"act\", \"chapter\", \"quest\", \"ending\"",
        );
    }
    for (key, most) in [("label", 128), ("about", 1000)] {
        if let Some(v) = o.get(key) {
            string(v, &o.at(key), most)?;
        }
    }
    let parent = match o.get("in") {
        None => None,
        Some(v) => {
            let id = name_id(v, &o.at("in"), ID_EXTRA)?;
            // One that stands before cannot be a part of this one, so there are no circles.
            match p.progress.find(id) {
                Some(at) if at < i => Some(at),
                Some(_) => {
                    return fail(
                        &o.at("in"),
                        format!("\"{id}\" must stand before what is a part of it"),
                    );
                }
                None => {
                    return fail(
                        &o.at("in"),
                        format!("progress node \"{id}\" does not exist"),
                    );
                }
            }
        }
    };
    let optional = match o.get("optional") {
        Some(v) => boolean(v, &o.at("optional"))?,
        None => false,
    };
    let cond = |key: &str| o.get(key).map(|v| condition(p, v, &o.at(key))).transpose();
    if let Some(v) = o.get("start") {
        check_start(p, v, &o.at("start"))?;
    }
    Ok(Node {
        parent,
        optional,
        needs: cond("needs")?,
        done: cond("done")?,
        failed: cond("failed")?,
        gives: match o.get("gives") {
            Some(v) => rewards(p, v, &o.at("gives"))?,
            None => Vec::new(),
        },
    })
}

/// Where a node begins. It is for people and for trying the game from there;
/// a running game does nothing with it.
fn check_start(p: &Project, v: &Value, path: &str) -> R<()> {
    let o = Obj::new(v, path)?;
    o.allow(&["scene", "at"])?;
    let id = name_id(o.req("scene")?, &o.at("scene"), ID_EXTRA)?;
    let Some(scene) = p.scene_index(id) else {
        return fail(&o.at("scene"), format!("scene \"{id}\" does not exist"));
    };
    if let Some(v) = o.get("at") {
        let at = string(v, &o.at("at"), 128)?;
        if !p.scenes[scene].entities.iter().any(|e| e.name == at) {
            return fail(
                &o.at("at"),
                format!("scene \"{id}\" has nothing called \"{at}\""),
            );
        }
    }
    Ok(())
}

fn rewards(p: &Project, v: &Value, path: &str) -> R<Vec<Reward>> {
    let list = array(v, path)?;
    if list.len() > MAX_REWARDS {
        return fail(path, format!("must NOT have more than {MAX_REWARDS} items"));
    }
    let mut out = Vec::with_capacity(list.len());
    for (i, item) in list.iter().enumerate() {
        let o = Obj::new(item, &format!("{path}/{i}"))?;
        o.allow(&["type", "var", "value"])?;
        let kind = string(o.req("type")?, &o.at("type"), 16)?;
        let (var, holds) = variable(p, &o)?;
        let at = o.at("value");
        let value = o.req("value")?;
        out.push(match kind {
            "set" => {
                let value = value_of(value, &at)?;
                fits(holds, &value, &at)?;
                Reward::Set(var.into(), value)
            }
            "add" => {
                let by = f64::from(float(value, &at, -BIG, BIG)?);
                fits(holds, &Var::Num(by), &at)?;
                Reward::Add(var.into(), by)
            }
            _ => return fail(&o.at("type"), "must be one of \"set\", \"add\""),
        });
    }
    Ok(out)
}
