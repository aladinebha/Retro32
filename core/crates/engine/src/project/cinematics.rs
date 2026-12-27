//! Reads the cinematics of a project (`crate::cinematic`). Their scenes are
//! already there, so everything that a track names is looked for.

use super::story::{fits, value_of, variable};
use super::variables::{check_text, undeclared};
use super::*;
use crate::cinematic::{Act, CameraTrack, Keys, LookTrack, MoveTrack, Shake, Shot, Tone, parts_of};
use crate::ecs::Entity;
use crate::vars::VarKind;

pub const MAX_CINEMATICS: usize = 64;
pub const MAX_TRACKS: usize = 32;
/// Keys, shots or items of one track.
pub const MAX_ITEMS: usize = 500;
/// Seconds.
pub const MAX_LENGTH: f32 = 600.0;
const MAX_MARKERS: usize = 100;

const ID_EXTRA: &[u8] = b"_-";

/// Their ids, for the stories that are read before them.
pub(super) fn ids(v: &Value) -> R<Vec<&str>> {
    let list = array(v, "/cinematics")?;
    if list.len() > MAX_CINEMATICS {
        return fail(
            "/cinematics",
            format!("must NOT have more than {MAX_CINEMATICS} items"),
        );
    }
    let mut ids: Vec<&str> = Vec::new();
    for (i, c) in list.iter().enumerate() {
        let o = Obj::new(c, &format!("/cinematics/{i}"))?;
        let id = name_id(o.req("id")?, &o.at("id"), ID_EXTRA)?;
        if ids.contains(&id) {
            return fail(&o.at("id"), format!("cinematic id \"{id}\" is duplicated"));
        }
        ids.push(id);
    }
    Ok(ids)
}

pub(super) fn load(p: &Project, markers: &mut MarkerTable, v: &Value) -> R<Vec<Cinematic>> {
    let list = array(v, "/cinematics")?;
    let each = list.iter().enumerate();
    each.map(|(i, c)| one(p, markers, c, &format!("/cinematics/{i}")))
        .collect()
}

/// The scene that a cinematic plays in, and what the tracks fill in.
struct Reader<'a> {
    p: &'a Project,
    scene: &'a SceneDef,
    seconds: f32,
    made: Cinematic,
}

fn scene_of(p: &Project, v: &Value, path: &str) -> R<usize> {
    let id = string(v, path, 64)?;
    match p.scene_index(id) {
        Some(i) => Ok(i),
        None => fail(path, format!("scene \"{id}\" does not exist")),
    }
}

fn one(p: &Project, markers: &mut MarkerTable, v: &Value, path: &str) -> R<Cinematic> {
    let o = Obj::new(v, path)?;
    o.allow(&[
        "id",
        "name",
        "scene",
        "seconds",
        "opens",
        "once",
        "skippable",
        "skipHint",
        "hud",
        "bars",
        "next",
        "markers",
        "tracks",
    ])?;
    let scene = scene_of(p, o.req("scene")?, &o.at("scene"))?;
    let seconds = float(o.req("seconds")?, &o.at("seconds"), 0.1, MAX_LENGTH)?;
    if let Some(v) = o.get("name") {
        string(v, &o.at("name"), 128)?;
    }
    let once = match o.get("once") {
        Some(v) => {
            let path = o.at("once");
            let name = string(v, &path, 32)?;
            if !crate::vars::key_ok(name) {
                return fail(&path, "is not the name of a variable");
            }
            let kind = match &p.variables {
                None => Some(VarKind::Any),
                Some(declared) => declared.exact(name).map(|d| d.kind),
            };
            match kind {
                Some(VarKind::Any | VarKind::Bool) => Some(name.into()),
                Some(_) => return fail(&path, "must be a variable that is true or false"),
                None => return undeclared(&path, name),
            }
        }
        None => None,
    };
    let next = match o.get("next") {
        Some(v) => {
            let n = Obj::new(v, &o.at("next"))?;
            n.allow(&["scene", "at"])?;
            let at = match n.get("at") {
                Some(v) => Some(string(v, &n.at("at"), 128)?.into()),
                None => None,
            };
            Some((scene_of(p, n.req("scene")?, &n.at("scene"))?, at))
        }
        None => None,
    };
    if let Some(v) = o.get("markers") {
        for (m, path) in items(v, &o.at("markers"), MAX_MARKERS)? {
            let m = Obj::new(m, &path)?;
            m.allow(&["time", "name"])?;
            float(m.req("time")?, &m.at("time"), 0.0, seconds)?;
            string(m.req("name")?, &m.at("name"), 128)?;
        }
    }
    let Some(def) = p.scenes.get(scene) else {
        return fail(path, "its scene does not exist");
    };
    let mut r = Reader {
        p,
        scene: def,
        seconds,
        made: Cinematic {
            id: string(o.req("id")?, &o.at("id"), 64)?.to_string(),
            scene,
            seconds,
            opens: opt_bool(&o, "opens", false)?,
            once,
            skippable: opt_bool(&o, "skippable", true)?,
            hint: None,
            hud: opt_bool(&o, "hud", false)?,
            bars: opt_float(&o, "bars", 0.0, 0.0, 0.8)?,
            next,
            flat: None,
            deep: None,
            moves: Vec::new(),
            looks: Vec::new(),
            acts: Vec::new(),
            texts: Vec::new(),
            cast: Vec::new(),
        },
    };
    if o.get("skipHint").is_some() {
        r.made.hint = Some(r.entity(&o, "skipHint")?.0);
    }
    let mut ids: Vec<&str> = Vec::new();
    for (t, path) in items(o.req("tracks")?, &o.at("tracks"), MAX_TRACKS)? {
        let t = Obj::new(t, &path)?;
        let id = name_id(t.req("id")?, &t.at("id"), ID_EXTRA)?;
        if ids.contains(&id) {
            return fail(&t.at("id"), format!("track id \"{id}\" is duplicated"));
        }
        ids.push(id);
        r.track(&t, markers)?;
    }
    let mut made = r.made;
    // In the order of the tracks where the times are the same, and what is
    // there in the first picture before anything else.
    type Place = (u32, bool, usize);
    let mut acts: Vec<(Place, (f32, Act))> = made
        .acts
        .into_iter()
        .enumerate()
        .map(|(i, a)| ((a.0.to_bits(), a.0 > 0.0 || !a.1.is_seen(), i), a))
        .collect();
    sort::sort_by(&mut acts, |a, b| a.0 < b.0);
    made.acts = acts.into_iter().map(|a| a.1).collect();
    for list in [&mut made.cast, &mut made.texts] {
        sort::sort(list);
        list.dedup();
    }
    Ok(made)
}

/// The items of a list with their paths.
fn items<'a>(v: &'a Value, path: &str, most: usize) -> R<Vec<(&'a Value, String)>> {
    let list = array(v, path)?;
    if list.len() > most {
        return fail(path, format!("must NOT have more than {most} items"));
    }
    let each = list.iter().enumerate();
    Ok(each.map(|(i, v)| (v, format!("{path}/{i}"))).collect())
}

/// Times go up from one item to the next, so a list has one order.
struct Clock(Option<f32>);

impl Clock {
    fn next(&mut self, o: &Obj, most: f32) -> R<f32> {
        let path = o.at("time");
        let at = float(o.req("time")?, &path, 0.0, most)?;
        if self.0.is_some_and(|before| at <= before) {
            return fail(&path, "must be later than the one before it");
        }
        self.0 = Some(at);
        // Never -0, whose bits sort last.
        Ok(at + 0.0)
    }
}

fn between(o: &Obj) -> R<Between> {
    let Some(v) = o.get("interpolation") else {
        return Ok(Between::Smooth);
    };
    match string(v, &o.at("interpolation"), 16)? {
        "smooth" => Ok(Between::Smooth),
        "linear" => Ok(Between::Linear),
        "step" => Ok(Between::Step),
        _ => fail(
            &o.at("interpolation"),
            "must be one of \"linear\", \"smooth\", \"step\"",
        ),
    }
}

fn one_number(o: &Obj, key: &str, lo: f32, hi: f32) -> R<Option<Vec3>> {
    match o.get(key) {
        Some(v) => Ok(Some(Vec3::new(float(v, &o.at(key), lo, hi)?, 0.0, 0.0))),
        None => Ok(None),
    }
}

/// A place in the scene: two numbers in 2D and three in 3D.
fn place(o: &Obj, key: &str, deep: bool) -> R<Option<Vec3>> {
    let Some(v) = o.get(key) else {
        return Ok(None);
    };
    Ok(Some(if deep {
        vec3(v, &o.at(key))?
    } else {
        let v = vec2(v, &o.at(key))?;
        Vec3::new(v.x, v.y, 0.0)
    }))
}

impl Reader<'_> {
    fn entity(&self, o: &Obj, key: &str) -> R<(Entity, &ComponentDefs)> {
        let path = o.at(key);
        let id: u32 = whole(o.req(key)?, &path, 1, i64::from(u32::MAX))?;
        match self.scene.entities.iter().find(|e| e.id == id) {
            Some(e) => Ok((Entity(id), &e.components)),
            None => fail(
                &path,
                format!("entity {id} is not in scene \"{}\"", self.scene.id),
            ),
        }
    }

    fn opt_entity(&self, o: &Obj, key: &str) -> R<Option<Entity>> {
        match o.get(key) {
            Some(_) => Ok(Some(self.entity(o, key)?.0)),
            None => Ok(None),
        }
    }

    /// A thing that can be written on.
    fn text(&self, o: &Obj, key: &str) -> R<Entity> {
        let (e, c) = self.entity(o, key)?;
        if c.text.is_none() {
            return fail(&o.at(key), "must be an entity with Text2D");
        }
        Ok(e)
    }

    fn track(&mut self, o: &Obj, markers: &mut MarkerTable) -> R<()> {
        if let Some(v) = o.get("name") {
            string(v, &o.at("name"), 128)?;
        }
        match string(o.req("type")?, &o.at("type"), 32)? {
            "camera" => self.camera(o),
            "move" => self.movement(o),
            "clip" => self.clips(o),
            "text" => self.words(o),
            "sound" => self.sounds(o),
            "show" => self.shows(o),
            "look" => self.look(o),
            "event" => self.events(o, markers),
            _ => fail(
                &o.at("type"),
                "must be one of \"camera\", \"move\", \"clip\", \"text\", \"sound\", \"show\", \"look\", \"event\"",
            ),
        }
    }

    fn camera(&mut self, o: &Obj) -> R<()> {
        o.allow(&["id", "name", "type", "view", "back", "shots"])?;
        let path = o.at("view");
        let deep = match (o.get("view"), self.p.kind) {
            (None, ProjectKind::TwoD) => false,
            (None, _) => true,
            (Some(v), kind) => {
                let deep = match string(v, &path, 8)? {
                    "2d" => false,
                    "3d" => true,
                    _ => return fail(&path, "must be one of \"2d\", \"3d\""),
                };
                let fits = match kind {
                    ProjectKind::TwoD => !deep,
                    ProjectKind::ThreeD => deep,
                    ProjectKind::Hybrid => true,
                };
                if !fits {
                    return fail(&path, "the project has no such view");
                }
                deep
            }
        };
        let track = if deep {
            &self.made.deep
        } else {
            &self.made.flat
        };
        if track.is_some() {
            return fail(&o.path, "is the second camera track for the same view");
        }
        let mut shots = Vec::new();
        let mut clock = Clock(None);
        for (s, path) in items(o.req("shots")?, &o.at("shots"), MAX_ITEMS)? {
            shots.push(self.shot(&Obj::new(s, &path)?, deep, &mut clock)?);
        }
        if shots.is_empty() {
            return fail(&o.at("shots"), "must NOT have fewer than 1 items");
        }
        let track = CameraTrack {
            back: opt_float(o, "back", 0.0, 0.0, 60.0)?,
            shots,
        };
        *(if deep {
            &mut self.made.deep
        } else {
            &mut self.made.flat
        }) = Some(track);
        Ok(())
    }

    fn shot(&self, o: &Obj, deep: bool, clock: &mut Clock) -> R<Shot> {
        o.allow(&[
            "time",
            "name",
            "blend",
            "follow",
            "shake",
            "interpolation",
            "keys",
        ])?;
        if let Some(v) = o.get("name") {
            string(v, &o.at("name"), 128)?;
        }
        let mut shot = Shot {
            at: clock.next(o, self.seconds)?,
            blend: opt_float(o, "blend", 0.0, 0.0, 60.0)?,
            follow: self.opt_entity(o, "follow")?,
            between: between(o)?,
            ..Shot::default()
        };
        if shot.follow.is_some() {
            let c = self.entity(o, "follow")?.1;
            let fits = if deep {
                c.transform3d.is_some()
            } else {
                c.transform2d.is_some()
            };
            if !fits {
                return fail(
                    &o.at("follow"),
                    "must be an entity with a place in this view",
                );
            }
        }
        if let Some(v) = o.get("shake") {
            let s = Obj::new(v, &o.at("shake"))?;
            s.allow(&["strength", "speed"])?;
            shot.shake = Some(Shake {
                strength: float(s.req("strength")?, &s.at("strength"), 0.0, 1000.0)?,
                speed: opt_float(&s, "speed", 8.0, 0.1, 60.0)?,
            });
        }
        let mut clock = Clock(None);
        for (i, (k, path)) in items(o.req("keys")?, &o.at("keys"), MAX_ITEMS)?
            .into_iter()
            .enumerate()
        {
            let k = Obj::new(k, &path)?;
            let lens = if deep {
                k.allow(&["time", "eye", "target", "fovY", "roll"])?;
                one_number(&k, "fovY", 5.0, 140.0)?.map(|v| v.scale(PI / 180.0))
            } else {
                k.allow(&["time", "centre", "zoom", "rotation"])?;
                one_number(&k, "zoom", 0.01, 64.0)?
            };
            let at = clock.next(&k, self.seconds)?;
            let must: &[&str] = if deep {
                &["eye", "target"]
            } else {
                &["centre"]
            };
            if i == 0 {
                for key in must {
                    k.req(key)?;
                }
            }
            let turn = if deep { "roll" } else { "rotation" };
            for (keys, v) in [
                (&mut shot.place, place(&k, must[0], deep)?),
                (&mut shot.target, place(&k, "target", true)?),
                (&mut shot.lens, lens),
                (&mut shot.roll, one_number(&k, turn, -1000.0, 1000.0)?),
            ] {
                keys.extend(v.map(|v| (at, v)));
            }
        }
        if shot.place.is_empty() {
            return fail(&o.at("keys"), "must NOT have fewer than 1 items");
        }
        Ok(shot)
    }

    fn movement(&mut self, o: &Obj) -> R<()> {
        o.allow(&["id", "name", "type", "entity", "interpolation", "keys"])?;
        let (entity, c) = self.entity(o, "entity")?;
        let deep = c.transform3d.is_some();
        if !deep && c.transform2d.is_none() {
            return fail(&o.at("entity"), "must be an entity with a transform");
        }
        let mut track = MoveTrack {
            entity,
            between: between(o)?,
            position: Vec::new(),
            rotation: Vec::new(),
            scale: Vec::new(),
        };
        let mut clock = Clock(None);
        for (k, path) in items(o.req("keys")?, &o.at("keys"), MAX_ITEMS)? {
            let k = Obj::new(k, &path)?;
            k.allow(&["time", "position", "rotation", "scale"])?;
            let at = clock.next(&k, self.seconds)?;
            let rotation = if deep {
                place(&k, "rotation", true)?
            } else {
                one_number(&k, "rotation", -BIG, BIG)?.map(|v| Vec3::new(0.0, 0.0, v.x))
            };
            for (keys, v) in [
                (&mut track.position, place(&k, "position", deep)?),
                (&mut track.rotation, rotation),
                (&mut track.scale, place(&k, "scale", deep)?),
            ] {
                keys.extend(v.map(|v| (at, v)));
            }
        }
        self.made.cast.push(entity);
        self.made.moves.push(track);
        Ok(())
    }

    fn has_clip(&self, c: &ComponentDefs, name: &str) -> bool {
        if let Some((player, _)) = &c.animation {
            return player.clips.iter().any(|k| k.name == name);
        }
        let own = c.sprite_animator.as_ref().map(|a| a.clips.as_slice());
        let sheet = c.sprite.as_ref().and_then(|s| self.p.asset(s.atlas));
        let sheet = sheet.and_then(|a| a.sheet.as_ref()).map(|s| &s.clips[..]);
        let mut all = [own, sheet.filter(|_| own.is_some())].into_iter().flatten();
        all.any(|clips| clips.iter().any(|k| k.name == name))
    }

    fn clips(&mut self, o: &Obj) -> R<()> {
        o.allow(&["id", "name", "type", "entity", "items"])?;
        let who = self.entity(o, "entity")?.0;
        let mut clock = Clock(None);
        for (v, path) in items(o.req("items")?, &o.at("items"), MAX_ITEMS)? {
            let k = Obj::new(v, &path)?;
            k.allow(&["time", "clip", "speed", "blend"])?;
            let at = clock.next(&k, self.seconds)?;
            let clip = string(k.req("clip")?, &k.at("clip"), 64)?;
            if !self.has_clip(self.entity(o, "entity")?.1, clip) {
                return fail(
                    &k.at("clip"),
                    format!("entity {} has no clip \"{clip}\"", who.0),
                );
            }
            let number = |key: &str, lo: f32, hi: f32| match k.get(key) {
                Some(v) => float(v, &k.at(key), lo, hi).map(Some),
                None => Ok(None),
            };
            let act = Act::Clip {
                who,
                clip: clip.into(),
                speed: number("speed", 0.0, 10.0)?,
                blend: number("blend", 0.0, 10.0)?,
            };
            self.made.acts.push((at, act));
        }
        self.made.cast.push(who);
        Ok(())
    }

    fn words(&mut self, o: &Obj) -> R<()> {
        o.allow(&["id", "name", "type", "entity", "speaker", "items"])?;
        let on = self.text(o, "entity")?;
        let speaker = match o.get("speaker") {
            Some(_) => Some(self.text(o, "speaker")?),
            None => None,
        };
        let mut clock = Clock(None);
        let mut end: Option<f32> = None;
        let mut ids: Vec<&str> = Vec::new();
        for (v, path) in items(o.req("items")?, &o.at("items"), MAX_ITEMS)? {
            let k = Obj::new(v, &path)?;
            k.allow(&["id", "time", "seconds", "who", "text"])?;
            if let Some(v) = k.get("id") {
                let id = name_id(v, &k.at("id"), ID_EXTRA)?;
                if ids.contains(&id) {
                    return fail(&k.at("id"), format!("line id \"{id}\" is duplicated"));
                }
                ids.push(id);
            }
            let at = clock.next(&k, self.seconds)?;
            if end.is_some_and(|end| at < end - 1.0e-4) {
                return fail(
                    &k.at("time"),
                    "must not begin before the one before it ends",
                );
            }
            let seconds = float(k.req("seconds")?, &k.at("seconds"), 0.05, MAX_LENGTH)?;
            let text = string(k.req("text")?, &k.at("text"), MAX_TEXT)?;
            check_text(self.p, text, &k.at("text"))?;
            let who = match k.get("who") {
                Some(v) => {
                    let id = name_id(v, &k.at("who"), ID_EXTRA)?;
                    match self.p.story.characters.iter().find(|c| c.id == id) {
                        Some(c) => Some(c),
                        None => {
                            return fail(
                                &k.at("who"),
                                format!("character \"{id}\" does not exist"),
                            );
                        }
                    }
                }
                None => None,
            };
            // Without a place for the name it stands before the words.
            let text = match who {
                Some(c) if speaker.is_none() => format!("{}: {text}", c.name).into(),
                _ => text.into(),
            };
            let name = speaker.zip(who).map(|(e, c)| (e, c.name.clone(), c.color));
            // A line that follows at once takes the place of this one.
            let gone = end.replace(at + seconds);
            if let Some(gone) = gone.filter(|gone| *gone < at) {
                self.made.acts.push((gone, Act::Silence(on, speaker)));
            }
            if name.is_none()
                && let Some(e) = speaker
            {
                self.made.acts.push((at, Act::Show(e, false)));
            }
            self.made.acts.push((at, Act::Words { on, text, name }));
        }
        if let Some(end) = end.filter(|end| *end < self.seconds) {
            self.made.acts.push((end, Act::Silence(on, speaker)));
        }
        for e in [Some(on), speaker].into_iter().flatten() {
            self.made.texts.push(e);
            self.made.cast.push(e);
        }
        Ok(())
    }

    fn sounds(&mut self, o: &Obj) -> R<()> {
        o.allow(&["id", "name", "type", "items"])?;
        let mut clock = Clock(None);
        for (v, path) in items(o.req("items")?, &o.at("items"), MAX_ITEMS)? {
            let k = Obj::new(v, &path)?;
            k.allow(&["time", "sound", "as", "volume", "fade", "entity"])?;
            let at = clock.next(&k, self.seconds)?;
            let kind = match k.get("as") {
                None => 0,
                Some(v) => match string(v, &k.at("as"), 16)? {
                    "sound" => 0,
                    "music" => 1,
                    "ambience" => 2,
                    _ => {
                        return fail(
                            &k.at("as"),
                            "must be one of \"sound\", \"music\", \"ambience\"",
                        );
                    }
                },
            };
            // Without a sound there is silence, into which only music and ambience can go over.
            let sound = if kind > 0 && k.get("sound").is_none() {
                0
            } else {
                asset_ref(self.p, &k, "sound", AssetKind::Sound)?
            };
            let volume = opt_float(&k, "volume", 1.0, 0.0, 4.0)?;
            let fade = match k.get("fade") {
                Some(v) => Some(float(v, &k.at("fade"), 0.0, 60.0)?),
                None => None,
            };
            let who = self.opt_entity(&k, "entity")?;
            let act = match kind {
                0 => Act::Sound(sound, who, volume),
                1 => Act::Music(sound, volume, fade),
                _ => Act::Ambience(sound, volume, fade),
            };
            self.made.acts.push((at, act));
        }
        Ok(())
    }

    fn shows(&mut self, o: &Obj) -> R<()> {
        o.allow(&["id", "name", "type", "entity", "items"])?;
        let e = self.entity(o, "entity")?.0;
        let mut clock = Clock(None);
        for (v, path) in items(o.req("items")?, &o.at("items"), MAX_ITEMS)? {
            let k = Obj::new(v, &path)?;
            k.allow(&["time", "visible"])?;
            let at = clock.next(&k, self.seconds)?;
            let on = boolean(k.req("visible")?, &k.at("visible"))?;
            self.made.acts.push((at, Act::Show(e, on)));
        }
        self.made.cast.push(e);
        Ok(())
    }

    fn look(&mut self, o: &Obj) -> R<()> {
        o.allow(&["id", "name", "type", "interpolation", "keys"])?;
        const NUMBERS: [(&str, Tone, f32); 6] = [
            ("glow", Tone::Glow, 4.0),
            ("grain", Tone::Grain, 1.0),
            ("vignette", Tone::Vignette, 1.0),
            ("fade", Tone::Fade, 1.0),
            ("fogNear", Tone::FogNear, 1.0e5),
            ("fogFar", Tone::FogFar, 1.0e5),
        ];
        const COLORS: [(&str, Tone); 7] = [
            ("fadeColor", Tone::FadeColor),
            ("clearColor", Tone::ClearColor),
            ("fogColor", Tone::FogColor),
            ("light", Tone::Light),
            ("sun", Tone::Sun),
            ("ambient", Tone::Ambient),
            ("ground", Tone::Ground),
        ];
        let mut tones: Vec<(Tone, Keys)> = Vec::new();
        let mut allowed: Vec<&str> = alloc::vec!["time"];
        allowed.extend(NUMBERS.iter().map(|n| n.0));
        allowed.extend(COLORS.iter().map(|n| n.0));
        let mut clock = Clock(None);
        for (v, path) in items(o.req("keys")?, &o.at("keys"), MAX_ITEMS)? {
            let k = Obj::new(v, &path)?;
            k.allow(&allowed)?;
            let at = clock.next(&k, self.seconds)?;
            let mut add = |tone: Tone, v: Vec3| match tones.iter_mut().find(|t| t.0 == tone) {
                Some((_, keys)) => keys.push((at, v)),
                None => tones.push((tone, alloc::vec![(at, v)])),
            };
            for (key, tone, most) in NUMBERS {
                if let Some(v) = one_number(&k, key, 0.0, most)? {
                    add(tone, v);
                }
            }
            for (key, tone) in COLORS {
                if let Some(v) = k.get(key) {
                    add(tone, parts_of(color(v, &k.at(key))?));
                }
            }
        }
        self.made.looks.push(LookTrack {
            between: between(o)?,
            tones,
        });
        Ok(())
    }

    fn events(&mut self, o: &Obj, markers: &mut MarkerTable) -> R<()> {
        o.allow(&["id", "name", "type", "items"])?;
        let mut before = 0.0;
        for (v, path) in items(o.req("items")?, &o.at("items"), MAX_ITEMS)? {
            let k = Obj::new(v, &path)?;
            // Several things may happen at once.
            let at = float(k.req("time")?, &k.at("time"), 0.0, self.seconds)? + 0.0;
            if at < before {
                return fail(&k.at("time"), "must not be earlier than the one before it");
            }
            before = at;
            let act = match string(k.req("type")?, &k.at("type"), 32)? {
                "event" => {
                    k.allow(&["time", "type", "name"])?;
                    let name = name_id(k.req("name")?, &k.at("name"), ID_EXTRA)?;
                    Act::Event(markers.intern(name))
                }
                "set" => {
                    k.allow(&["time", "type", "var", "value"])?;
                    let (var, kind) = variable(self.p, &k)?;
                    let value = value_of(k.req("value")?, &k.at("value"))?;
                    fits(kind, &value, &k.at("value"))?;
                    Act::Set(var.into(), value)
                }
                "add" => {
                    k.allow(&["time", "type", "var", "value"])?;
                    let (var, kind) = variable(self.p, &k)?;
                    let by = f64::from(float(k.req("value")?, &k.at("value"), -BIG, BIG)?);
                    fits(kind, &crate::vars::Var::Num(by), &k.at("value"))?;
                    Act::Add(var.into(), by)
                }
                _ => {
                    return fail(&k.at("type"), "must be one of \"event\", \"set\", \"add\"");
                }
            };
            self.made.acts.push((at, act));
        }
        Ok(())
    }
}
