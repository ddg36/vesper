// The symbolic layer. Once a song is a score, transposing, retiming,
// extending, merging and restructuring are text operations: microseconds, no
// GPU, and testable with no engine running. Everything in this file is a pure
// function over ABC notation. The engine only ever sees the result.
//
// ABC in one paragraph: lines of `K:value` fields, then a body of notes.
// A note is an optional accidental (^ _ =), a letter (C-G, A-B for the lower
// octave, c-g, a-b for the next one up), then octave marks (' up, , down) and
// a length (digits, / for halves). `"Cm7"` before a note is a chord symbol,
// `|` is a bar line, `%` starts a comment, `z` is a rest.

use std::fmt::Write as _;

/// The seven letters of the scale, in the order ABC walks them upward.
const LETTERS: [char; 7] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/// Semitones above the tonic for each of those letters.
const SEMIS: [i32; 7] = [0, 2, 4, 5, 7, 9, 11];

/// A parsed score: its comment lines, its fields in the order they were
/// written, and one entry per voice. A score with no `V:` field has exactly
/// one voice with an empty id, which emits as a plain single-voice score.
#[derive(Clone, Debug, Default)]
pub struct Score {
    /// The `%` lines above the fields — where the recipe lives.
    pub comments: Vec<String>,
    /// `(key, value)` for every `X:`, `T:`, `M:`, `L:`, `Q:`, `K:`… field.
    pub fields: Vec<(char, String)>,
    pub voices: Vec<Voice>,
}

#[derive(Clone, Debug, Default)]
pub struct Voice {
    /// `1`, `2`… or empty for a score that never named a voice.
    pub id: String,
    /// What this voice plays, for the person and for the merge.
    pub name: String,
    /// The body lines, bar lines and all, exactly as they will be emitted.
    pub lines: Vec<String>,
}

/// Which part of the arrangement a score is contributing to a merge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Melody,
    Harmony,
    Rhythm,
    Bass,
}

impl Role {
    pub const ALL: [Role; 4] = [Role::Melody, Role::Harmony, Role::Rhythm, Role::Bass];

    pub fn name(self) -> &'static str {
        match self {
            Role::Melody => "Melody",
            Role::Harmony => "Harmony",
            Role::Rhythm => "Rhythm",
            Role::Bass => "Bass",
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Role::Melody => "melody",
            Role::Harmony => "harmony",
            Role::Rhythm => "rhythm",
            Role::Bass => "bass",
        }
    }

    pub fn parse(text: &str) -> Option<Role> {
        Role::ALL
            .into_iter()
            .find(|r| r.id() == text.trim().to_lowercase())
    }
}

/// How two or more scores become one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Merge {
    /// Every part becomes its own voice and they play together. This is the
    /// one that sounds like an arrangement rather than a collision.
    Counterpoint,
    /// The melody of the first part over the chords of the second.
    Harmony,
    /// One after another: a medley, not a mashup.
    Medley,
}

impl Merge {
    pub fn parse(text: &str) -> Merge {
        match text.trim().to_lowercase().as_str() {
            "harmony" => Merge::Harmony,
            "medley" => Merge::Medley,
            _ => Merge::Counterpoint,
        }
    }
}

// ---------------------------------------------------------------- parse / emit

/// Reads a score. Anything it does not understand travels through untouched,
/// so a round trip never loses a line.
pub fn parse(text: &str) -> Score {
    let mut out = Score::default();
    let mut in_body = false;
    // `V:` means two different things: in the header it declares a voice and
    // its name, in the body it says which voice the following lines belong to.
    // `K:` separates the two, by the standard. Either way the id is what
    // identifies a voice: real transcriptions declare the same voice many
    // times and then alternate between them bar by bar, so a `V:` is always a
    // switch to a voice that may already exist, never a new one by itself.
    let mut current: Option<usize> = None;

    for raw in text.lines() {
        let line = raw.trim_end();
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        // A comment before the body is header material (the recipe); inside
        // the body it is a section marker and belongs to the voice.
        if trimmed.starts_with('%') {
            if in_body {
                let at = voice_at(&mut out.voices, &mut current);
                out.voices[at].lines.push(trimmed.to_owned());
            } else {
                out.comments.push(trimmed.to_owned());
            }
            continue;
        }
        if let Some((key, value)) = as_field(trimmed) {
            if key == 'V' {
                let (id, name) = voice_head(&value);
                let at = match out.voices.iter().position(|v| v.id == id) {
                    Some(at) => at,
                    None => {
                        out.voices.push(Voice {
                            id,
                            name: name.clone(),
                            lines: Vec::new(),
                        });
                        out.voices.len() - 1
                    }
                };
                // A later declaration may be the one that carries the name.
                if !name.is_empty() {
                    out.voices[at].name = name;
                }
                // Before `K:` this only declares; after it, it switches.
                if in_body {
                    current = Some(at);
                }
                continue;
            }
            if in_body {
                // An inline field inside the body (a key change mid-piece).
                let at = voice_at(&mut out.voices, &mut current);
                out.voices[at].lines.push(trimmed.to_owned());
            } else {
                if key == 'K' {
                    in_body = true; // K: is the last header field, by the standard.
                                    // With voices declared but none chosen yet, the music that
                                    // follows belongs to the first one.
                    current = if out.voices.is_empty() { None } else { Some(0) };
                }
                out.fields.push((key, value));
            }
            continue;
        }
        in_body = true;
        let at = voice_at(&mut out.voices, &mut current);
        out.voices[at].lines.push(trimmed.to_owned());
    }
    if out.voices.is_empty() {
        out.voices.push(Voice::default());
    }
    out
}

/// Where the next body line goes: the voice being written to, or a new unnamed
/// one for a score that never used `V:` at all.
fn voice_at(voices: &mut Vec<Voice>, current: &mut Option<usize>) -> usize {
    match *current {
        Some(at) if at < voices.len() => at,
        _ => {
            if voices.is_empty() {
                voices.push(Voice::default());
            }
            let at = 0;
            *current = Some(at);
            at
        }
    }
}

/// `K:Cm` → `('K', "Cm")`. A field is one letter, a colon, then its value.
fn as_field(line: &str) -> Option<(char, String)> {
    let mut chars = line.chars();
    let key = chars.next()?;
    if !key.is_ascii_alphabetic() || chars.next()? != ':' {
        return None;
    }
    Some((key.to_ascii_uppercase(), line[2..].trim().to_owned()))
}

/// `1 name="Melody"` → `("1", "Melody")`.
fn voice_head(value: &str) -> (String, String) {
    let id = value.split_whitespace().next().unwrap_or("1").to_owned();
    // A real header carries more than the name (`snm=`, `clef=`…), so the name
    // ends at its own closing quote, not at the end of the line.
    let name = value
        .split_once("name=")
        .map(|(_, rest)| {
            let rest = rest.trim_start();
            match rest.strip_prefix('"') {
                Some(quoted) => quoted.split('"').next().unwrap_or("").to_owned(),
                None => rest.split_whitespace().next().unwrap_or("").to_owned(),
            }
        })
        .unwrap_or_default();
    (id, name)
}

/// Writes the score back out. Valid ABC, and stable: emit(parse(x)) == emit(parse(emit(parse(x)))).
pub fn emit(score: &Score) -> String {
    let mut out = String::new();
    for c in &score.comments {
        let _ = writeln!(out, "{c}");
    }
    let named = score.voices.len() > 1 || score.voices.iter().any(|v| !v.id.is_empty());
    // K: must be the last header field, so the declarations go before it.
    let (before, after): (Vec<_>, Vec<_>) = score.fields.iter().partition(|(k, _)| *k != 'K');
    for (k, v) in before {
        let _ = writeln!(out, "{k}:{v}");
    }
    if named {
        for v in &score.voices {
            let id = if v.id.is_empty() { "1" } else { &v.id };
            if v.name.is_empty() {
                let _ = writeln!(out, "V:{id}");
            } else {
                let _ = writeln!(out, "V:{id} name=\"{}\"", v.name);
            }
        }
    }
    for (k, v) in after {
        let _ = writeln!(out, "{k}:{v}");
    }
    for v in &score.voices {
        if named {
            let _ = writeln!(out, "V:{}", if v.id.is_empty() { "1" } else { &v.id });
        }
        for line in &v.lines {
            let _ = writeln!(out, "{line}");
        }
    }
    out
}

// ---------------------------------------------------------------------- fields

impl Score {
    pub fn field(&self, key: char) -> Option<&str> {
        self.fields
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| v.as_str())
    }

    pub fn set_field(&mut self, key: char, value: &str) {
        match self.fields.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = value.to_owned(),
            None => self.fields.push((key, value.to_owned())),
        }
    }

    /// The tempo from `Q:1/4=120`, or from a bare `Q:120`.
    pub fn bpm(&self) -> Option<f64> {
        let q = self.field('Q')?;
        let text = q.rsplit('=').next()?.trim();
        text.parse().ok().filter(|b: &f64| *b > 0.0)
    }

    /// Keeps the beat unit the score already declared, so `Q:1/4=120` stays a
    /// quarter-note tempo rather than silently becoming something else.
    pub fn set_bpm(&mut self, bpm: f64) {
        let unit = self
            .field('Q')
            .and_then(|q| q.split_once('='))
            .map(|(u, _)| u.trim().to_owned())
            .unwrap_or_else(|| "1/4".into());
        self.set_field('Q', &format!("{unit}={}", round2(bpm)));
    }

    /// `K:Cm` → `"Cm"`. An unkeyed score is treated as C major.
    pub fn key(&self) -> String {
        self.field('K').unwrap_or("C").trim().to_owned()
    }

    /// The `L:` unit as `(numerator, denominator)`; `1/8` when unset.
    pub fn unit(&self) -> (u32, u32) {
        let text = self.field('L').unwrap_or("1/8");
        let (n, d) = text.split_once('/').unwrap_or(("1", "8"));
        (n.trim().parse().unwrap_or(1), d.trim().parse().unwrap_or(8))
    }

    /// How many bar lines the longest voice holds. The measure of length.
    pub fn bars(&self) -> usize {
        self.voices
            .iter()
            .map(|v| {
                v.lines
                    .iter()
                    .filter(|l| !l.starts_with('%'))
                    .map(|l| l.matches('|').count())
                    .sum::<usize>()
            })
            .max()
            .unwrap_or(0)
    }

    /// The section markers transcription leaves behind: `% chorus` and where.
    pub fn sections(&self) -> Vec<(String, usize)> {
        let mut out = Vec::new();
        let mut bar = 0usize;
        for line in self
            .voices
            .first()
            .map(|v| v.lines.as_slice())
            .unwrap_or(&[])
        {
            if let Some(rest) = line.strip_prefix('%') {
                let tag = rest.trim().trim_start_matches('%').trim().to_lowercase();
                if !tag.is_empty() && !tag.starts_with("vesper-") {
                    out.push((tag, bar));
                }
            } else {
                bar += line.matches('|').count();
            }
        }
        out
    }

    /// Seconds this score lasts, from its tempo and its length. The duration
    /// maths the whole feature leans on: measured within about 1 %.
    pub fn seconds(&self) -> Option<f64> {
        let bpm = self.bpm()?;
        let (bn, bd) = self.meter();
        let (qn, qd) = self.beat_unit();
        // Beats per bar = (meter / beat unit).
        let beats_per_bar = (f64::from(bn) / f64::from(bd)) / (f64::from(qn) / f64::from(qd));
        Some(self.bars() as f64 * beats_per_bar * 60.0 / bpm)
    }

    /// `M:4/4` → `(4, 4)`.
    fn meter(&self) -> (u32, u32) {
        let text = self.field('M').unwrap_or("4/4");
        let (n, d) = text.split_once('/').unwrap_or(("4", "4"));
        (n.trim().parse().unwrap_or(4), d.trim().parse().unwrap_or(4))
    }

    /// The note the tempo counts, from `Q:1/4=120`.
    fn beat_unit(&self) -> (u32, u32) {
        let text = self
            .field('Q')
            .and_then(|q| q.split_once('='))
            .map(|(u, _)| u.trim().to_owned())
            .unwrap_or_else(|| "1/4".into());
        let (n, d) = text.split_once('/').unwrap_or(("1", "4"));
        (n.trim().parse().unwrap_or(1), d.trim().parse().unwrap_or(4))
    }
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

// ----------------------------------------------------------------- transposing

/// Moves every note by whole letters of the scale, which is what keeps a
/// melody recognisable: the accidentals travel with their notes and the key
/// signature carries the real interval. `+1` turns Cm into Dm.
pub fn transpose(score: &Score, letters: i32) -> Score {
    let mut out = score.clone();
    if letters % 7 == 0 && letters != 0 {
        // A whole number of octaves: notes move, the key does not.
    } else if letters == 0 {
        return out;
    }
    let from = out.key();
    out.set_field('K', &shift_key(&from, letters));
    for voice in &mut out.voices {
        for line in &mut voice.lines {
            if !line.starts_with('%') {
                *line = shift_line(line, letters);
            }
        }
    }
    out
}

/// Re-keys a score to the key the person asked for, by the shortest letter move.
pub fn to_key(score: &Score, target: &str) -> Score {
    let want = target.trim();
    if want.is_empty() {
        return score.clone();
    }
    let here = letter_of(&score.key());
    let there = letter_of(want);
    match (here, there) {
        (Some(a), Some(b)) => {
            let mut out = transpose(score, i32::from(b) - i32::from(a));
            out.set_field('K', want);
            out
        }
        _ => score.clone(),
    }
}

/// `"Cm"` → index of C. The mode suffix is left alone.
fn letter_of(key: &str) -> Option<u8> {
    let first = key.chars().next()?.to_ascii_uppercase();
    LETTERS.iter().position(|l| *l == first).map(|p| p as u8)
}

/// Keeps the accidental and the mode, moves the tonic letter.
fn shift_key(key: &str, letters: i32) -> String {
    let mut chars = key.chars();
    let Some(first) = chars.next() else {
        return key.to_owned();
    };
    let Some(at) = LETTERS
        .iter()
        .position(|l| *l == first.to_ascii_uppercase())
    else {
        return key.to_owned();
    };
    let next = LETTERS[(at as i32 + letters).rem_euclid(7) as usize];
    format!("{next}{}", chars.as_str())
}

/// Walks one body line and moves the notes and chord roots it holds, leaving
/// decorations, lengths, bar lines, rests and inline fields exactly as they are.
fn shift_line(line: &str, letters: i32) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            // A chord symbol: only its root letter moves.
            '"' => {
                let end = find(&chars, i + 1, '"');
                let inner: String = chars[i + 1..end.min(chars.len())].iter().collect();
                let _ = write!(out, "\"{}\"", shift_chord(&inner, letters));
                i = end + 1;
            }
            // Decorations and annotations carry no pitch.
            '!' | '+' => {
                let end = find(&chars, i + 1, c);
                out.extend(&chars[i..=end.min(chars.len() - 1)]);
                i = end + 1;
            }
            // An inline field, including a key change, which must move too.
            '[' if chars.get(i + 2) == Some(&':') => {
                let end = find(&chars, i + 1, ']');
                let inner: String = chars[i + 1..end.min(chars.len())].iter().collect();
                let moved = match as_field(&inner) {
                    Some(('K', value)) => format!("K:{}", shift_key(&value, letters)),
                    _ => inner,
                };
                let _ = write!(out, "[{moved}]");
                i = end + 1;
            }
            '%' => {
                out.extend(&chars[i..]);
                break;
            }
            'A'..='G' | 'a'..='g' => {
                let (note, next) = read_note(&chars, i);
                out.push_str(&shift_note(&note, letters));
                i = next;
            }
            _ => {
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

fn find(chars: &[char], from: usize, needle: char) -> usize {
    chars[from.min(chars.len())..]
        .iter()
        .position(|c| *c == needle)
        .map(|p| p + from)
        .unwrap_or(chars.len() - 1)
}

/// A note is its letter plus the octave marks that follow it. The accidental
/// before it stays where it is: a diatonic move keeps it.
fn read_note(chars: &[char], at: usize) -> (String, usize) {
    let mut end = at + 1;
    while end < chars.len() && (chars[end] == '\'' || chars[end] == ',') {
        end += 1;
    }
    (chars[at..end].iter().collect(), end)
}

/// Letter plus octave marks, as one number on the scale, moved, and written back.
fn shift_note(note: &str, letters: i32) -> String {
    let mut it = note.chars();
    let Some(head) = it.next() else {
        return note.to_owned();
    };
    let Some(at) = LETTERS.iter().position(|l| *l == head.to_ascii_uppercase()) else {
        return note.to_owned();
    };
    let mut octave = if head.is_ascii_lowercase() { 1 } else { 0 };
    for c in it {
        match c {
            '\'' => octave += 1,
            ',' => octave -= 1,
            _ => {}
        }
    }
    let moved = (octave * 7 + at as i32) + letters;
    let letter = LETTERS[moved.rem_euclid(7) as usize];
    let oct = moved.div_euclid(7);
    let mut out = String::new();
    if oct >= 1 {
        out.push(letter.to_ascii_lowercase());
        for _ in 1..oct {
            out.push('\'');
        }
    } else {
        out.push(letter);
        for _ in 0..-oct {
            out.push(',');
        }
    }
    out
}

/// `Cm7` → `Dm7`. The quality rides along; only the root moves.
fn shift_chord(chord: &str, letters: i32) -> String {
    let mut chars = chord.chars();
    let Some(root) = chars.next() else {
        return chord.to_owned();
    };
    if !LETTERS.contains(&root.to_ascii_uppercase()) {
        return chord.to_owned();
    }
    let rest: String = chars.collect();
    // A slash chord carries a bass note that has to move with it.
    match rest.split_once('/') {
        Some((quality, bass)) => format!(
            "{}{quality}/{}",
            shift_key(&root.to_string(), letters),
            shift_chord(bass, letters)
        ),
        None => format!("{}{rest}", shift_key(&root.to_string(), letters)),
    }
}

// --------------------------------------------------------------------- retiming

/// The tempo that makes this score last exactly as long as the person asked.
/// Measured against the engine repeatedly at about 1 % error.
pub fn stretch(score: &Score, want_seconds: f64) -> Score {
    let mut out = score.clone();
    if let (Some(bpm), Some(now)) = (score.bpm(), score.seconds()) {
        if want_seconds > 0.0 && now > 0.0 {
            out.set_bpm((bpm * now / want_seconds).clamp(20.0, 300.0));
        }
    }
    out
}

/// Longer without going slower: the body repeats from `from` until it is long
/// enough. Repeating bars keeps the energy a tempo drop takes away.
pub fn repeat_to(score: &Score, want_bars: usize, from: usize) -> Score {
    let mut out = score.clone();
    let have = score.bars();
    if have == 0 || want_bars <= have {
        return out;
    }
    for voice in &mut out.voices {
        let body: Vec<String> = voice
            .lines
            .iter()
            .filter(|l| !l.starts_with('%'))
            .cloned()
            .collect();
        if body.is_empty() {
            continue;
        }
        // Skip the intro: a repeat that starts at bar one restarts the song.
        let mut bar = 0usize;
        let tail: Vec<String> = body
            .iter()
            .filter(|line| {
                let before = bar;
                bar += line.matches('|').count();
                before >= from
            })
            .cloned()
            .collect();
        let tail = if tail.is_empty() { body.clone() } else { tail };
        let per = tail
            .iter()
            .map(|l| l.matches('|').count())
            .sum::<usize>()
            .max(1);
        let rounds = (want_bars.saturating_sub(have) + per - 1) / per;
        for _ in 0..rounds {
            voice.lines.extend(tail.iter().cloned());
        }
    }
    out
}

/// Puts two scores on the same note length, always towards the smaller unit so
/// nothing has to be rounded away.
pub fn same_unit(a: &mut Score, b: &mut Score) {
    let (an, ad) = a.unit();
    let (bn, bd) = b.unit();
    let left = f64::from(an) / f64::from(ad);
    let right = f64::from(bn) / f64::from(bd);
    let (unit, factor_a, factor_b) = if left <= right {
        ((an, ad), 1, (right / left).round() as u32)
    } else {
        ((bn, bd), (left / right).round() as u32, 1)
    };
    scale_lengths(a, factor_a);
    scale_lengths(b, factor_b);
    let text = format!("{}/{}", unit.0, unit.1);
    a.set_field('L', &text);
    b.set_field('L', &text);
}

/// Multiplies every note length by a whole number, which is what changing the
/// `L:` unit to a smaller one means for the notes already written.
fn scale_lengths(score: &mut Score, factor: u32) {
    if factor <= 1 {
        return;
    }
    for voice in &mut score.voices {
        for line in &mut voice.lines {
            if line.starts_with('%') {
                continue;
            }
            let chars: Vec<char> = line.chars().collect();
            let mut out = String::with_capacity(line.len());
            let mut i = 0;
            while i < chars.len() {
                let c = chars[i];
                if c.is_ascii_alphabetic() && !matches!(c, 'x' | 'X') {
                    out.push(c);
                    i += 1;
                    // Octave marks first, then the length that belongs to the note.
                    while i < chars.len() && (chars[i] == '\'' || chars[i] == ',') {
                        out.push(chars[i]);
                        i += 1;
                    }
                    let start = i;
                    while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '/') {
                        i += 1;
                    }
                    let len: String = chars[start..i].iter().collect();
                    out.push_str(&scale_length(&len, factor));
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            *line = out;
        }
    }
}

/// `""` → the factor, `"2"` → 2×factor, `"/2"` → the halves divided out first.
fn scale_length(len: &str, factor: u32) -> String {
    if len.is_empty() {
        return factor.to_string();
    }
    if let Some(rest) = len.strip_prefix('/') {
        let div: u32 = if rest.is_empty() {
            2
        } else {
            rest.parse().unwrap_or(2)
        };
        return if div == factor {
            String::new()
        } else if div % factor == 0 {
            format!("/{}", div / factor)
        } else if factor % div == 0 {
            (factor / div).to_string()
        } else {
            format!("{factor}/{div}")
        };
    }
    match len.split_once('/') {
        Some((num, den)) => {
            let n: u32 = num.parse().unwrap_or(1) * factor;
            format!("{n}/{den}")
        }
        None => (len.parse::<u32>().unwrap_or(1) * factor).to_string(),
    }
}

// ----------------------------------------------------------------------- merging

/// One part of an arrangement: a score and what it is there to play.
pub struct Part<'a> {
    pub score: &'a Score,
    pub role: Role,
    pub title: String,
}

/// Two or more scores become one. Everything here is text and arithmetic, so a
/// four-voice arrangement costs nothing and can be previewed before any render.
pub fn merge(parts: &[Part<'_>], mode: Merge, key: Option<&str>) -> Score {
    if parts.is_empty() {
        return Score::default();
    }
    // The first part sets the key and the tempo; the others are moved onto it.
    let target_key = key
        .map(str::to_owned)
        .unwrap_or_else(|| parts[0].score.key());
    let target_bpm = parts[0].score.bpm();

    let mut moved: Vec<Score> = parts
        .iter()
        .map(|p| {
            let mut s = to_key(p.score, &target_key);
            if let (Some(bpm), Some(now)) = (target_bpm, s.bpm()) {
                // Same tempo, same length: the voices have to line up by bar.
                if (bpm - now).abs() > 0.01 {
                    s.set_bpm(bpm);
                }
            }
            s
        })
        .collect();

    // Everything has to count time the same way before the voices can meet.
    for i in 1..moved.len() {
        let (left, right) = moved.split_at_mut(i);
        same_unit(&mut left[0], &mut right[0]);
    }

    let mut out = Score::default();
    out.fields = moved[0].fields.clone();
    out.set_field('T', &title_of(parts, mode));
    out.set_field('K', &target_key);
    out.comments.push(format!(
        "% vesper-merge {}",
        match mode {
            Merge::Counterpoint => "counterpoint",
            Merge::Harmony => "harmony",
            Merge::Medley => "medley",
        }
    ));
    for p in parts {
        out.comments
            .push(format!("% vesper-part {} {}", p.role.id(), p.title));
    }

    match mode {
        Merge::Medley => {
            // One voice, the parts one after another, each announced.
            let mut lines = Vec::new();
            for (p, s) in parts.iter().zip(&moved) {
                lines.push(format!("% {}", p.title.to_lowercase()));
                lines.extend(main_voice(s));
            }
            out.voices.push(Voice {
                id: "1".into(),
                name: "Medley".into(),
                lines,
            });
        }
        Merge::Harmony => {
            // The melody of the first over the accompaniment of the rest: the
            // chord symbols of the others are what gets kept.
            let melody = moved[0].voices.first().cloned().unwrap_or_default();
            out.voices.push(Voice {
                id: "1".into(),
                name: Role::Melody.name().into(),
                lines: melody.lines,
            });
            for (n, s) in moved.iter().enumerate().skip(1) {
                let lines: Vec<String> = main_voice(s)
                    .iter()
                    .map(|l| chords_only(l))
                    .filter(|l| !l.trim().is_empty())
                    .collect();
                out.voices.push(Voice {
                    id: (n + 1).to_string(),
                    name: Role::Harmony.name().into(),
                    lines,
                });
            }
        }
        Merge::Counterpoint => {
            // Every part keeps its own notes as its own voice. This is the one
            // that sounds like an arrangement.
            for (n, (p, s)) in parts.iter().zip(&moved).enumerate() {
                let lines = main_voice(s);
                let shifted = match p.role {
                    // A bass part belongs an octave down, a melody an octave up.
                    Role::Bass => shift_voice(&lines, -7),
                    Role::Melody if n > 0 => shift_voice(&lines, 7),
                    _ => lines,
                };
                out.voices.push(Voice {
                    id: (n + 1).to_string(),
                    name: p.role.name().into(),
                    lines: shifted,
                });
            }
        }
    }
    out
}

/// What a part contributes to an arrangement: its main voice. A transcription
/// comes back with several (SheetSage2 gives a `Vocal` and an `Ins`), and they
/// are played at the same time, not one after the other — flattening them into
/// one stream made a part twice as long as the song it came from. One part is
/// one line in the arrangement; its other voices are left for a mix that asks
/// for them by name.
fn main_voice(score: &Score) -> Vec<String> {
    score
        .voices
        .iter()
        .find(|v| {
            v.lines
                .iter()
                .any(|l| !l.starts_with('%') && l.contains('|'))
        })
        .or_else(|| score.voices.first())
        .map(|v| v.lines.clone())
        .unwrap_or_default()
}

fn shift_voice(lines: &[String], letters: i32) -> Vec<String> {
    lines
        .iter()
        .map(|l| {
            if l.starts_with('%') {
                l.clone()
            } else {
                shift_line(l, letters)
            }
        })
        .collect()
}

/// Keeps a line's chord symbols and bar lines, drops its notes: an
/// accompaniment part written from a melody line.
fn chords_only(line: &str) -> String {
    if line.starts_with('%') {
        return line.to_owned();
    }
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    let mut bar_open = true;
    while i < chars.len() {
        match chars[i] {
            '"' => {
                let end = find(&chars, i + 1, '"');
                out.extend(&chars[i..=end.min(chars.len() - 1)]);
                // A chord with no note under it says nothing: give it a whole bar.
                out.push_str("z4");
                bar_open = false;
                i = end + 1;
            }
            '|' => {
                if bar_open {
                    out.push_str("z4");
                }
                out.push('|');
                bar_open = true;
                i += 1;
            }
            _ => i += 1,
        }
    }
    out
}

fn title_of(parts: &[Part<'_>], mode: Merge) -> String {
    let names: Vec<&str> = parts.iter().map(|p| p.title.as_str()).collect();
    let joined = names.join(match mode {
        Merge::Medley => " then ",
        _ => " x ",
    });
    joined.chars().take(120).collect()
}

/// How much of a source survives into the remix. The slider is one number and
/// this turns it into the five things that number can actually mean, each one
/// a real difference in what reaches the engine — not a label on a prompt.
///
/// * **100** the whole score, played note for note (`melody` mode)
/// * **60-99** the whole score, but the chords may be rewritten (`full` mode)
/// * **25-59** only the chords: the harmony survives, the melody is reinvented
/// * **1-24** only the key, tempo and metre: the song's bones, nothing else
/// * **0** nothing at all — the style alone, as if no track had been dropped
pub fn shape(score: &Score, audio: u8) -> (Score, &'static str) {
    match audio {
        0 => (Score::default(), "full"),
        1..=24 => {
            // The header alone: same key, same tempo, same metre, new music.
            let mut bones = Score::default();
            bones.fields = score.fields.clone();
            bones.voices.push(Voice::default());
            (bones, "full")
        }
        25..=59 => {
            let lines: Vec<String> = main_voice(score)
                .iter()
                .map(|l| chords_only(l))
                .filter(|l| !l.trim().is_empty())
                .collect();
            // Not every transcription names its chords. Asking for "only the
            // harmony" of a score that has none would hand the engine bars of
            // silence, so it falls back to the level below instead: the key,
            // the tempo and the metre, which that score really does carry.
            if !lines.iter().any(|l| l.contains('"')) {
                return shape(score, 10);
            }
            let mut harmony = score.clone();
            harmony.voices = vec![Voice {
                id: String::new(),
                name: String::new(),
                lines,
            }];
            (harmony, "full")
        }
        60..=99 => (score.clone(), "full"),
        _ => (score.clone(), "melody"),
    }
}

/// Neutralizes a vocal lane for instrumental rendering. YuE2 treats a voice
/// whose id or name says `Vocal` as something to sing, even when the style
/// prompt says `instrumental, no vocals`; the official instrumental flow moves
/// the vocal notes out of the vocal lane. This keeps the notes where they are
/// musically useful, but renames the lane so the engine no longer sees a singer.
pub fn to_instrumental(score: &Score) -> Score {
    let mut out = score.clone();
    for (n, v) in out.voices.iter_mut().enumerate() {
        if is_vocal_voice(v) {
            v.id = format!("Ins{}", n + 1);
            v.name = "Instrumental".to_owned();
        }
    }
    out
}

fn is_vocal_voice(v: &Voice) -> bool {
    let id = v.id.to_lowercase();
    let name = v.name.to_lowercase();
    id.contains("vocal")
        || name.contains("vocal")
        || id.contains("sing")
        || name.contains("sing")
        || id.contains("voice")
        || name.contains("voice")
        || id.contains("lyric")
        || name.contains("lyric")
}

/// Smoothly between two scores: bar for bar, the further along, the more of
/// the second one. At 0.0 it is the first score, at 1.0 the second.
pub fn morph(a: &Score, b: &Score, at: f64) -> Score {
    let at = at.clamp(0.0, 1.0);
    let mut left = a.clone();
    let mut right = to_key(b, &a.key());
    same_unit(&mut left, &mut right);

    let la: Vec<String> = left
        .voices
        .first()
        .map(|v| v.lines.clone())
        .unwrap_or_default();
    let lb: Vec<String> = right
        .voices
        .first()
        .map(|v| v.lines.clone())
        .unwrap_or_default();
    let bars_a = bar_list(&la);
    let bars_b = bar_list(&lb);
    let total = bars_a.len().max(bars_b.len());

    let mut lines = Vec::with_capacity(total);
    for n in 0..total {
        // A bar is taken from the second score once the crossing point passes it.
        let crossed = total > 1 && (n as f64 / (total - 1) as f64) >= 1.0 - at;
        let pick = if crossed {
            bars_b.get(n % bars_b.len().max(1))
        } else {
            bars_a.get(n % bars_a.len().max(1))
        };
        if let Some(bar) = pick {
            lines.push(bar.clone());
        }
    }
    let mut out = left.clone();
    out.set_field(
        'T',
        &format!(
            "{} -> {}",
            a.field('T').unwrap_or("A"),
            b.field('T').unwrap_or("B")
        ),
    );
    if let Some(bpm) = a.bpm().zip(b.bpm()).map(|(x, y)| x + (y - x) * at) {
        out.set_bpm(bpm);
    }
    out.voices = vec![Voice {
        id: String::new(),
        name: String::new(),
        lines,
    }];
    out
}

/// The bars of a body, one per entry, comments dropped.
fn bar_list(lines: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for line in lines.iter().filter(|l| !l.starts_with('%')) {
        for bar in line.split('|') {
            if !bar.trim().is_empty() {
                out.push(format!("{} |", bar.trim()));
            }
        }
    }
    out
}

// ------------------------------------------------------------- what fits what

/// How well two scores would go together, and why. Answered with no GPU, so a
/// whole library can be ranked before a second of rendering is spent.
#[derive(Debug, PartialEq)]
pub struct Fit {
    /// 0 to 100.
    pub score: u32,
    /// How far apart the keys are on the circle of fifths, 0 to 6.
    pub key_distance: u32,
    /// The faster tempo over the slower one, 1.0 when they match.
    pub tempo_ratio: f64,
    /// Section names both scores have.
    pub shared_sections: Vec<String>,
    /// The suggestion in one word: counterpoint, harmony or medley.
    pub suggest: &'static str,
}

pub fn fit(a: &Score, b: &Score) -> Fit {
    let key_distance = fifths_distance(&a.key(), &b.key());
    let (fast, slow) = match (a.bpm().unwrap_or(120.0), b.bpm().unwrap_or(120.0)) {
        (x, y) if x >= y => (x, y.max(1.0)),
        (x, y) => (y, x.max(1.0)),
    };
    let tempo_ratio = round2(fast / slow);

    let sa = a.sections();
    let sb = b.sections();
    let mut shared: Vec<String> = sa
        .iter()
        .map(|(t, _)| t.clone())
        .filter(|t| sb.iter().any(|(o, _)| o == t))
        .collect();
    shared.sort();
    shared.dedup();

    // A near key and a near tempo are what make a mashup work; shared sections
    // are what make it work well.
    let key_points = 45u32.saturating_sub(key_distance * 8);
    let tempo_points = match tempo_ratio {
        r if r <= 1.03 => 40,
        r if r <= 1.15 => 30,
        r if r <= 1.5 => 18,
        r if r <= 2.05 => 22, // double tempo is a musical relationship, not a clash
        _ => 5,
    };
    let section_points = (shared.len() as u32 * 5).min(15);
    let score = (key_points + tempo_points + section_points).min(100);

    let suggest = if key_distance <= 1 && tempo_ratio <= 1.06 {
        "counterpoint"
    } else if key_distance <= 3 {
        "harmony"
    } else {
        "medley"
    };
    Fit {
        score,
        key_distance,
        tempo_ratio,
        shared_sections: shared,
        suggest,
    }
}

/// Steps around the circle of fifths between two keys, 0 to 6. A minor key is
/// read through its relative major, which is where it actually sits.
fn fifths_distance(a: &str, b: &str) -> u32 {
    let (Some(x), Some(y)) = (fifths_of(a), fifths_of(b)) else {
        return 6;
    };
    let raw = (x - y).abs();
    raw.min(12 - raw) as u32
}

fn fifths_of(key: &str) -> Option<i32> {
    let letter = letter_of(key)?;
    let mut semis = SEMIS[letter as usize];
    let rest: String = key.chars().skip(1).collect();
    if rest.starts_with('#') {
        semis += 1;
    } else if rest.starts_with('b') && !rest.to_lowercase().starts_with("bm") {
        semis -= 1;
    }
    // A minor key shares its signature with the major a minor third above.
    if rest.to_lowercase().contains('m') && !rest.to_lowercase().contains("maj") {
        semis += 3;
    }
    // Semitones to position on the circle of fifths.
    Some((semis * 7).rem_euclid(12))
}

/// Every way to pick at least one of `n` parts, shortest first: four tracks
/// give the fifteen combinations the plan asks for.
pub fn combinations(n: usize) -> Vec<Vec<usize>> {
    let mut out: Vec<Vec<usize>> = (1..(1u32 << n.min(8)))
        .map(|mask| (0..n).filter(|i| mask >> i & 1 == 1).collect())
        .collect();
    out.sort_by(|a, b| a.len().cmp(&b.len()).then_with(|| a.cmp(b)));
    out
}

// ------------------------------------------------------------------- the roll
//
// The bridge to the Composer. A piano roll is a list of notes with a pitch, a
// start and a length; a score is text. These two functions are the whole
// connection between them, which is why the Composer can edit anything the
// forge made and the forge can render anything the Composer draws.
//
// Time is counted in **ticks**: quarters of the score's `L:` unit. That is fine
// enough for the `/2` and `3/2` lengths ABC writes and coarse enough to stay
// whole numbers, so a roll never drifts.

/// Quarters of the `L:` unit. `A` is one unit, so four ticks.
pub const TICKS: u32 = 4;

/// Semitones above C for each letter of the scale.
const PITCH: [i32; 7] = [0, 2, 4, 5, 7, 9, 11];
/// Which letters take a sharp, in the order they take it: F C G D A E B.
const SHARP_ORDER: [usize; 7] = [3, 0, 4, 1, 5, 2, 6];
/// How many sharps (or, negative, flats) a major key has, by its tonic's semitone.
const SIGNATURE: [i32; 12] = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];

/// One note of a roll. `midi` is the usual number, 60 being middle C — which
/// is plain `C` in ABC.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Note {
    pub midi: u8,
    /// Ticks from the start of the piece.
    pub at: u32,
    pub len: u32,
}

impl Score {
    /// The accidental each letter carries from the key signature: +1 sharp,
    /// -1 flat, 0 natural.
    fn signature(&self) -> [i32; 7] {
        let key = self.key();
        let mut out = [0; 7];
        let Some(letter) = letter_of(&key) else {
            return out;
        };
        let rest: String = key.chars().skip(1).collect();
        let lower = rest.to_lowercase();
        let mut semis = PITCH[letter as usize];
        if rest.starts_with('#') {
            semis += 1;
        } else if rest.starts_with('b') && !lower.starts_with("bm") {
            semis -= 1;
        }
        // A minor key has the signature of the major a minor third above it.
        if lower.contains('m') && !lower.contains("maj") {
            semis += 3;
        }
        let count = SIGNATURE[semis.rem_euclid(12) as usize];
        for n in 0..count.unsigned_abs() as usize {
            // Sharps go round the circle one way, flats the other.
            let at = if count > 0 {
                SHARP_ORDER[n]
            } else {
                SHARP_ORDER[6 - n]
            };
            out[at] = count.signum();
        }
        out
    }

    /// How many ticks one beat holds. Without beat lines a bar is a box and
    /// the rhythm inside it cannot be read.
    pub fn beat_ticks(&self) -> u32 {
        let (mn, _) = self.meter();
        (self.bar_ticks() / mn.max(1)).max(1)
    }

    /// How many ticks a bar holds, from `M:` and `L:`.
    pub fn bar_ticks(&self) -> u32 {
        let (mn, md) = self.meter();
        let (ln, ld) = self.unit();
        // A bar is (metre / unit) units long.
        let units = (f64::from(mn) / f64::from(md)) / (f64::from(ln) / f64::from(ld));
        ((units * f64::from(TICKS)).round() as u32).max(TICKS)
    }
}

/// Every note of a score's main voice, as a roll. Chords come out as notes that
/// start together; rests become the gaps between them.
pub fn notes(score: &Score) -> Vec<Note> {
    let sig = score.signature();
    let mut out = Vec::new();
    let mut at = 0u32;
    for line in main_voice(score).iter().filter(|l| !l.starts_with('%')) {
        at = read_line(line, &sig, at, &mut out);
    }
    out.sort_by_key(|n| (n.at, n.midi));
    out
}

/// Walks one body line, adding its notes and moving the clock.
fn read_line(line: &str, sig: &[i32; 7], start: u32, out: &mut Vec<Note>) -> u32 {
    let chars: Vec<char> = line.chars().collect();
    let mut at = start;
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            // What carries no pitch and no time.
            '"' | '!' | '+' => {
                i = find(&chars, i + 1, chars[i]) + 1;
            }
            '%' => break,
            '[' => {
                let end = find(&chars, i + 1, ']');
                let inner: String = chars[i + 1..end.min(chars.len())].iter().collect();
                if as_field(&inner).is_some() {
                    i = end + 1;
                    continue;
                }
                // A chord: every note starts here, and the length written after
                // the bracket belongs to all of them.
                let mut stack = Vec::new();
                read_line(&inner, sig, at, &mut stack);
                let (len, next) = read_length(&chars, end + 1);
                let len = if len == TICKS {
                    stack.first().map(|n: &Note| n.len).unwrap_or(TICKS)
                } else {
                    len
                };
                for mut note in stack {
                    note.at = at;
                    note.len = len;
                    out.push(note);
                }
                at += len;
                i = next;
            }
            // A rest takes time and makes no sound.
            'z' | 'Z' | 'x' | 'X' => {
                let (len, next) = read_length(&chars, i + 1);
                at += len;
                i = next;
            }
            '^' | '_' | '=' | 'A'..='G' | 'a'..='g' => {
                let (midi, next) = read_pitch(&chars, i, sig);
                match midi {
                    Some(midi) => {
                        let (len, after) = read_length(&chars, next);
                        out.push(Note { midi, at, len });
                        at += len;
                        i = after;
                    }
                    None => i += 1,
                }
            }
            _ => i += 1,
        }
    }
    at
}

/// An accidental, a letter and its octave marks, as a MIDI number.
fn read_pitch(chars: &[char], at: usize, sig: &[i32; 7]) -> (Option<u8>, usize) {
    let mut i = at;
    let mut written: Option<i32> = None;
    while i < chars.len() {
        match chars[i] {
            '^' => written = Some(written.unwrap_or(0) + 1),
            '_' => written = Some(written.unwrap_or(0) - 1),
            '=' => written = Some(0),
            _ => break,
        }
        i += 1;
    }
    let Some(&head) = chars.get(i) else {
        return (None, i);
    };
    let Some(letter) = LETTERS.iter().position(|l| *l == head.to_ascii_uppercase()) else {
        return (None, at + 1);
    };
    i += 1;
    // Middle C is plain `C`; lowercase is the octave above, marks move further.
    let mut octave = if head.is_ascii_lowercase() { 1 } else { 0 };
    while i < chars.len() && (chars[i] == '\'' || chars[i] == ',') {
        octave += if chars[i] == '\'' { 1 } else { -1 };
        i += 1;
    }
    // Written accidentals win; otherwise the key signature decides.
    let shift = written.unwrap_or(sig[letter]);
    let midi = 60 + octave * 12 + PITCH[letter] + shift;
    (u8::try_from(midi.clamp(0, 127)).ok(), i)
}

/// The length written after a note, in ticks. Nothing written is one `L:` unit.
fn read_length(chars: &[char], at: usize) -> (u32, usize) {
    let mut i = at;
    let mut num = String::new();
    while i < chars.len() && chars[i].is_ascii_digit() {
        num.push(chars[i]);
        i += 1;
    }
    let mut den = String::new();
    let mut halves = 0u32;
    while i < chars.len() && chars[i] == '/' {
        halves += 1;
        i += 1;
        while i < chars.len() && chars[i].is_ascii_digit() {
            den.push(chars[i]);
            i += 1;
        }
    }
    let numerator: u32 = num.parse().unwrap_or(1);
    let denominator: u32 = match (halves, den.parse::<u32>()) {
        (0, _) => 1,
        (_, Ok(d)) if d > 0 => d,
        // `/` alone is a half, `//` a quarter, and so on.
        (h, _) => 1 << h,
    };
    ((TICKS * numerator / denominator.max(1)).max(1), i)
}

/// A roll back into a score. The header comes from `like`, so a song edited in
/// the Composer keeps its key, its tempo and its metre.
pub fn from_notes(roll: &[Note], like: &Score) -> Score {
    let mut out = Score::default();
    out.fields = like.fields.clone();
    if out.field('L').is_none() {
        out.set_field('L', "1/8");
    }
    if out.field('M').is_none() {
        out.set_field('M', "4/4");
    }
    let sig = out.signature();
    let bar = out.bar_ticks();

    let mut sorted: Vec<Note> = roll.iter().copied().filter(|n| n.len > 0).collect();
    sorted.sort_by_key(|n| (n.at, n.midi));

    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    let mut at = 0u32;
    let mut i = 0;
    while i < sorted.len() || at % bar != 0 {
        // A bar line every time the clock crosses one.
        if at > 0 && at % bar == 0 {
            line.push_str("| ");
            // Four bars to a line keeps the text readable and diffable.
            if (at / bar) % 4 == 0 {
                lines.push(line.trim_end().to_owned());
                line = String::new();
            }
        }
        if i >= sorted.len() {
            // Fill the last bar so it is whole.
            let rest = bar - at % bar;
            line.push_str(&format!("z{} ", ticks_as_length(rest)));
            at += rest;
            continue;
        }
        if sorted[i].at > at {
            let gap = (sorted[i].at - at).min(bar - at % bar);
            line.push_str(&format!("z{} ", ticks_as_length(gap)));
            at += gap;
            continue;
        }
        // Everything starting on this tick is one chord.
        let here: Vec<Note> = sorted[i..]
            .iter()
            .take_while(|n| n.at == sorted[i].at)
            .copied()
            .collect();
        let len = here
            .iter()
            .map(|n| n.len)
            .min()
            .unwrap_or(TICKS)
            .min(bar - at % bar)
            .max(1);
        let spelled: Vec<String> = here.iter().map(|n| spell(n.midi, &sig)).collect();
        if spelled.len() > 1 {
            line.push_str(&format!("[{}]{} ", spelled.join(""), ticks_as_length(len)));
        } else {
            line.push_str(&format!("{}{} ", spelled[0], ticks_as_length(len)));
        }
        at += len;
        i += here.len();
    }
    if !line.trim().is_empty() {
        lines.push(format!("{}|", line.trim_end()));
    } else if let Some(last) = lines.last_mut() {
        if !last.ends_with('|') {
            last.push_str(" |");
        }
    }
    out.voices.push(Voice {
        id: String::new(),
        name: String::new(),
        lines,
    });
    out
}

/// Ticks as the length ABC writes after a note: nothing for one unit.
fn ticks_as_length(ticks: u32) -> String {
    match (ticks / TICKS, ticks % TICKS) {
        (1, 0) => String::new(),
        (whole, 0) => whole.to_string(),
        (0, 2) => "/".to_owned(),
        (0, rest) => format!("/{}", TICKS / rest.max(1)),
        (whole, rest) => format!("{}/{}", whole * TICKS + rest, TICKS),
    }
}

/// A MIDI number as ABC, spelled to fit the key: a note the signature already
/// sharpens needs no `^` in front of it.
fn spell(midi: u8, sig: &[i32; 7]) -> String {
    let midi = i32::from(midi);
    let octave = (midi - 60).div_euclid(12);
    let semi = (midi - 60).rem_euclid(12);
    // The letter whose signature pitch matches, or the one below it plus a sharp.
    let (letter, shift) = match LETTERS
        .iter()
        .enumerate()
        .find(|(n, _)| PITCH[*n] + sig[*n] == semi)
    {
        Some((n, _)) => (n, None),
        None => match LETTERS
            .iter()
            .enumerate()
            .find(|(n, _)| PITCH[*n] + sig[*n] == semi - 1)
        {
            Some((n, _)) => (n, Some(1)),
            None => {
                let n = LETTERS
                    .iter()
                    .enumerate()
                    .find(|(n, _)| PITCH[*n] + sig[*n] == semi + 1)
                    .map(|(n, _)| n)
                    .unwrap_or(0);
                (n, Some(-1))
            }
        },
    };
    let mut out = String::new();
    match shift {
        Some(1) => out.push('^'),
        Some(-1) => out.push('_'),
        _ => {}
    }
    if octave >= 1 {
        out.push(LETTERS[letter].to_ascii_lowercase());
        for _ in 1..octave {
            out.push('\'');
        }
    } else {
        out.push(LETTERS[letter]);
        for _ in 0..-octave {
            out.push(',');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const BT: &str = "% vesper-title Bloody Tears\nX:1\nT:Bloody Tears\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\n% intro\n\"Dm\"A2 A2 \"Gm\"B2 c2 | \"A7\"d4 z4 |\n% chorus\n\"Dm\"f2 e2 d2 c2 | \"Dm\"d8 |\n";

    #[test]
    fn a_score_survives_a_round_trip() {
        let once = emit(&parse(BT));
        assert_eq!(
            once,
            emit(&parse(&once)),
            "parsing what we emitted gives the same thing back"
        );
        assert!(once.contains("K:Dm"), "the key is kept");
        assert!(
            once.contains("% vesper-title Bloody Tears"),
            "the recipe is kept"
        );
        assert!(once.contains("% intro"), "section markers stay in the body");
    }

    #[test]
    fn a_real_transcription_has_as_many_voices_as_it_names() {
        // What SheetSage2 actually emits: the same voices declared again and
        // again in the header, then a body that alternates between them. Each
        // `V:` is a switch, so the piece has two voices and all of its bars —
        // reading every `V:` as a new voice gave fifty-six voices of four bars.
        let real = "X:1\nM:2/4\nL:1/32\nQ:1/4=114\n\
V:Vocal name=\"Vocal Melody\" snm=\"Vocal\"\nV:Ins name=\"Ins Melody\" snm=\"Inst.\"\n\
V:Vocal name=\"Vocal Melody\" snm=\"Vocal\"\nV:Ins name=\"Ins Melody\" snm=\"Inst.\"\n\
K:Dm\nV:Vocal\nA4 | B4 |\nV:Ins\nD,4 | E,4 |\nV:Vocal\nc4 | d4 |\nV:Ins\nF,4 | G,4 |\n";
        let s = parse(real);
        assert_eq!(
            s.voices.len(),
            2,
            "two voices, declared four times: {:?}",
            s.voices.iter().map(|v| &v.id).collect::<Vec<_>>()
        );
        assert_eq!(s.voices[0].id, "Vocal");
        assert_eq!(
            s.voices[0].name, "Vocal Melody",
            "the name ends at its own quote"
        );
        assert_eq!(s.voices[1].name, "Ins Melody");
        assert_eq!(
            s.voices[0].lines,
            vec!["A4 | B4 |".to_owned(), "c4 | d4 |".to_owned()],
            "the switches append"
        );
        assert_eq!(
            s.bars(),
            4,
            "every bar of the longest voice, not of one chunk"
        );
        assert_eq!(s.key(), "Dm");
        let once = emit(&s);
        assert_eq!(
            once,
            emit(&parse(&once)),
            "a second trip changes nothing:\n{once}"
        );
        assert_eq!(
            once.matches("V:Vocal").count(),
            2,
            "declared once, switched to once:\n{once}"
        );
    }

    #[test]
    fn a_many_voiced_score_survives_a_round_trip() {
        // `V:` declarations sit in the header, before `K:`. Reading them as the
        // start of the body put the `K:` line inside the music and lost the key.
        let two = "X:1\nT:Both\nM:4/4\nL:1/8\nQ:1/4=150\nV:1 name=\"Melody\"\nV:2 name=\"Bass\"\nK:Dm\nV:1\n\"Dm\"A4 |\nV:2\nD,4 |\n";
        let s = parse(two);
        assert_eq!(s.key(), "Dm", "the key is a field, not a note");
        assert_eq!(s.bpm(), Some(150.0));
        assert_eq!(s.voices.len(), 2);
        assert_eq!(s.voices[0].name, "Melody");
        assert_eq!(s.voices[1].name, "Bass");
        assert_eq!(s.voices[1].lines, vec!["D,4 |".to_owned()]);
        let once = emit(&s);
        assert_eq!(
            once,
            emit(&parse(&once)),
            "a second trip changes nothing:\n{once}"
        );
        assert_eq!(
            once.matches("V:1").count(),
            2,
            "declared once, switched to once:\n{once}"
        );
        assert!(once.contains("K:Dm"), "{once}");
        // The key line comes after the declarations and before the music.
        let at = |needle: &str| once.find(needle).unwrap();
        assert!(
            at("V:2 name=") < at("K:Dm") && at("K:Dm") < at("\"Dm\"A4"),
            "{once}"
        );
    }

    #[test]
    fn fields_and_measurements_are_read() {
        let s = parse(BT);
        assert_eq!(s.key(), "Dm");
        assert_eq!(s.bpm(), Some(150.0));
        assert_eq!(s.unit(), (1, 8));
        assert_eq!(s.bars(), 4);
        assert_eq!(
            s.sections(),
            vec![("intro".to_owned(), 0), ("chorus".to_owned(), 2)]
        );
        // 4 bars of 4/4 at 150 quarter notes a minute = 16 beats = 6.4 s.
        assert!(
            (s.seconds().unwrap() - 6.4).abs() < 0.01,
            "got {:?}",
            s.seconds()
        );
    }

    #[test]
    fn transposing_moves_notes_chords_and_the_key_together() {
        let up = transpose(&parse(BT), 1);
        let text = emit(&up);
        assert!(text.contains("K:Em"), "Dm up one letter is Em: {text}");
        assert!(
            text.contains("\"Em\""),
            "the chord root moves with it: {text}"
        );
        assert!(text.contains("\"Am\""), "Gm becomes Am: {text}");
        assert!(text.contains("\"B7\""), "A7 keeps its quality: {text}");
        // B up one letter crosses into the next octave as lowercase c.
        assert_eq!(shift_note("B", 1), "c");
        assert_eq!(shift_note("c", -1), "B");
        assert_eq!(shift_note("b", 1), "c'");
        assert_eq!(shift_note("C,", -1), "B,,");
        assert_eq!(shift_note("C", 7), "c");
    }

    #[test]
    fn transposing_leaves_lengths_and_decorations_alone() {
        assert_eq!(shift_line("\"Dm\"A2 A2 z4 |", 1), "\"Em\"B2 B2 z4 |");
        assert_eq!(shift_line("!fermata!A4 |", 1), "!fermata!B4 |");
        assert_eq!(shift_line("[K:Dm]A2 |", 1), "[K:Em]B2 |");
        assert_eq!(shift_line("A2 | % chorus here", 1), "B2 | % chorus here");
        // A slash chord moves its bass note too.
        assert_eq!(shift_chord("Cmaj7/G", 1), "Dmaj7/A");
    }

    #[test]
    fn re_keying_takes_the_shortest_way_and_keeps_the_name() {
        let s = parse(BT);
        let a = to_key(&s, "Am");
        assert_eq!(a.key(), "Am");
        assert!(
            emit(&a).contains("\"Am\""),
            "the Dm chord became Am: {}",
            emit(&a)
        );
        assert_eq!(to_key(&s, "").key(), "Dm", "no target means no change");
    }

    #[test]
    fn a_tempo_is_solved_from_the_duration_wanted() {
        let s = parse(BT); // 6.4 s at 150
        let slow = stretch(&s, 12.8);
        assert_eq!(slow.bpm(), Some(75.0), "twice as long is half the tempo");
        assert!((slow.seconds().unwrap() - 12.8).abs() < 0.01);
        assert!(emit(&slow).contains("Q:1/4=75"), "the beat unit is kept");
    }

    #[test]
    fn length_comes_from_repeating_bars_not_from_slowing_down() {
        let s = parse(BT);
        let long = repeat_to(&s, 8, 2);
        assert!(long.bars() >= 8, "got {} bars", long.bars());
        assert_eq!(
            long.bpm(),
            Some(150.0),
            "the energy is kept: the tempo did not move"
        );
        assert_eq!(
            repeat_to(&s, 2, 0).bars(),
            4,
            "already long enough is left alone"
        );
    }

    #[test]
    fn two_scores_are_put_on_the_same_note_length() {
        let mut a = parse("X:1\nL:1/8\nK:C\nA2 B2 |\n");
        let mut b = parse("X:1\nL:1/4\nK:C\nA B |\n");
        same_unit(&mut a, &mut b);
        assert_eq!(
            a.unit(),
            (1, 8),
            "the smaller unit wins, so nothing is rounded away"
        );
        assert_eq!(b.unit(), (1, 8));
        assert!(
            emit(&b).contains("A2 B2"),
            "the notes were doubled to match: {}",
            emit(&b)
        );
        assert_eq!(scale_length("", 2), "2");
        assert_eq!(scale_length("/2", 2), "");
        assert_eq!(scale_length("3", 2), "6");
    }

    #[test]
    fn counterpoint_gives_every_part_its_own_voice() {
        let a = parse(BT);
        let b = parse(
            "X:1\nT:Bloodlines\nM:4/4\nL:1/8\nQ:1/4=150\nK:Gm\n\"Gm\"G2 A2 B2 c2 | \"D7\"d8 |\n",
        );
        let parts = vec![
            Part {
                score: &a,
                role: Role::Melody,
                title: "Bloody Tears".into(),
            },
            Part {
                score: &b,
                role: Role::Bass,
                title: "Bloodlines".into(),
            },
        ];
        let out = merge(&parts, Merge::Counterpoint, None);
        let text = emit(&out);
        assert_eq!(out.voices.len(), 2, "two parts, two voices");
        assert!(text.contains("V:1 name=\"Melody\""), "{text}");
        assert!(text.contains("V:2 name=\"Bass\""), "{text}");
        assert!(text.contains("K:Dm"), "the first part sets the key: {text}");
        assert!(
            text.contains("% vesper-merge counterpoint"),
            "the recipe records the merge: {text}"
        );
        assert!(text.contains("% vesper-part bass Bloodlines"), "{text}");
        assert_eq!(out.key(), "Dm");
    }

    #[test]
    fn a_part_contributes_one_line_however_many_voices_it_has() {
        // A transcription's voices sound together. Laying them end to end made
        // a 109-bar song into a 218-bar part of the arrangement.
        let two = "X:1\nT:Both\nM:4/4\nL:1/8\nQ:1/4=120\nV:Vocal name=\"V\"\nV:Ins name=\"I\"\nK:Dm\nV:Vocal\nA4 | B4 |\nV:Ins\nD,4 | E,4 |\n";
        let part = parse(two);
        assert_eq!(part.bars(), 2, "two voices of two bars is a two-bar piece");
        let out = merge(
            &[Part {
                score: &part,
                role: Role::Melody,
                title: "T".into(),
            }],
            Merge::Counterpoint,
            None,
        );
        assert_eq!(out.bars(), 2, "and it stays two bars in the arrangement");
        assert_eq!(out.voices.len(), 1, "one part is one voice");
        assert!(
            emit(&out).contains("A4 | B4 |"),
            "the main voice is the one with the music: {}",
            emit(&out)
        );
    }

    #[test]
    fn harmony_keeps_one_melody_over_the_others_chords() {
        let a = parse(BT);
        let b = parse("X:1\nT:B\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\n\"Dm\"A4 \"Gm\"B4 |\n");
        let out = merge(
            &[
                Part {
                    score: &a,
                    role: Role::Melody,
                    title: "A".into(),
                },
                Part {
                    score: &b,
                    role: Role::Harmony,
                    title: "B".into(),
                },
            ],
            Merge::Harmony,
            None,
        );
        let text = emit(&out);
        assert!(
            text.contains("\"Dm\"z4"),
            "the accompaniment is chords with time under them: {text}"
        );
        assert!(
            !text.split("V:2").nth(1).unwrap().contains("A4"),
            "the second part lost its notes: {text}"
        );
    }

    #[test]
    fn a_medley_plays_one_after_the_other() {
        let a = parse(BT);
        let b = parse("X:1\nT:B\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\nA4 B4 |\n");
        let out = merge(
            &[
                Part {
                    score: &a,
                    role: Role::Melody,
                    title: "First".into(),
                },
                Part {
                    score: &b,
                    role: Role::Melody,
                    title: "Second".into(),
                },
            ],
            Merge::Medley,
            None,
        );
        assert_eq!(out.voices.len(), 1, "a medley is one voice");
        assert!(
            out.bars() >= a.bars() + b.bars(),
            "both scores are in there end to end"
        );
        assert!(emit(&out).contains("% second"), "each part is announced");
    }

    #[test]
    fn a_merge_can_be_forced_into_a_chosen_key() {
        let a = parse(BT);
        let out = merge(
            &[Part {
                score: &a,
                role: Role::Melody,
                title: "A".into(),
            }],
            Merge::Counterpoint,
            Some("Am"),
        );
        assert_eq!(out.key(), "Am");
    }

    #[test]
    fn morphing_crosses_from_one_score_to_the_other() {
        let a = parse("X:1\nT:A\nM:4/4\nL:1/8\nQ:1/4=100\nK:C\nA8 | A8 | A8 | A8 |\n");
        let b = parse("X:1\nT:B\nM:4/4\nL:1/8\nQ:1/4=200\nK:C\nG8 | G8 | G8 | G8 |\n");
        assert!(
            emit(&morph(&a, &b, 0.0)).contains("A8"),
            "at zero it is the first score"
        );
        let end = emit(&morph(&a, &b, 1.0));
        assert!(
            end.contains("G8") && !end.contains("A8"),
            "at one it is the second: {end}"
        );
        let half = morph(&a, &b, 0.5);
        let text = emit(&half);
        assert!(
            text.contains("A8") && text.contains("G8"),
            "halfway holds both: {text}"
        );
        assert_eq!(half.bpm(), Some(150.0), "the tempo meets in the middle");
    }

    #[test]
    fn how_much_of_a_source_survives_is_five_real_things() {
        let src = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\n\"Dm\"A2 B2 c2 d2 | \"Gm\"e8 |\n");

        let (all, mode) = shape(&src, 100);
        assert_eq!(mode, "melody", "everything survives, note for note");
        assert!(emit(&all).contains("A2 B2 c2 d2"), "{}", emit(&all));

        let (most, mode) = shape(&src, 80);
        assert_eq!(
            mode, "full",
            "the melody stays, the chords may be rewritten"
        );
        assert!(emit(&most).contains("A2 B2"));

        let (chords, mode) = shape(&src, 40);
        assert_eq!(mode, "full");
        let text = emit(&chords);
        assert!(
            text.contains("\"Dm\"") && text.contains("\"Gm\""),
            "the harmony survives: {text}"
        );
        assert!(!text.contains("A2 B2 c2 d2"), "the melody is gone: {text}");
        assert_eq!(chords.key(), "Dm", "and it is still in the same key");

        let bare = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\nA2 B2 c2 d2 | e8 |\n");
        let (fallback, _) = shape(&bare, 40);
        assert_eq!(
            fallback.bars(),
            0,
            "a score with no chords cannot give its chords; it gives its bones"
        );
        assert_eq!(fallback.key(), "Dm");
        assert!(
            !emit(&fallback).contains("z4"),
            "and never bars of silence: {}",
            emit(&fallback)
        );

        let (bones, _) = shape(&src, 10);
        let text = emit(&bones);
        assert_eq!(bones.key(), "Dm", "the key is the bone that is kept");
        assert_eq!(bones.bpm(), Some(150.0), "and the tempo");
        assert!(
            !text.contains("\"Dm\"A2"),
            "nothing of the music itself: {text}"
        );
        assert_eq!(bones.bars(), 0);

        let (none, _) = shape(&src, 0);
        assert_eq!(none.bars(), 0);
        assert_eq!(
            emit(&none).trim(),
            "",
            "nothing at all, as if no track had been dropped"
        );
    }

    #[test]
    fn fit_ranks_what_goes_together() {
        let same = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=150\nK:Dm\n% chorus\nA4 |\n");
        let near = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=152\nK:Gm\n% chorus\nG4 |\n");
        let far = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=60\nK:F#\nA4 |\n");
        let good = fit(&same, &near);
        let bad = fit(&same, &far);
        assert!(good.score > bad.score, "{good:?} should beat {bad:?}");
        assert_eq!(good.shared_sections, vec!["chorus".to_owned()], "{good:?}");
        assert_eq!(fit(&same, &same).key_distance, 0);
        assert_eq!(fit(&same, &same).suggest, "counterpoint");
        assert_eq!(bad.suggest, "medley");
        // Dm and Gm are one step apart on the circle of fifths.
        assert_eq!(good.key_distance, 1, "{good:?}");
    }

    #[test]
    fn four_parts_give_the_fifteen_combinations() {
        let all = combinations(4);
        assert_eq!(all.len(), 15, "4 single + 6 dual + 4 triple + 1 full");
        assert_eq!(all.iter().filter(|c| c.len() == 1).count(), 4);
        assert_eq!(all.iter().filter(|c| c.len() == 2).count(), 6);
        assert_eq!(all.iter().filter(|c| c.len() == 3).count(), 4);
        assert_eq!(
            all.last().unwrap(),
            &vec![0, 1, 2, 3],
            "the full mix comes last"
        );
        assert_eq!(combinations(1), vec![vec![0]]);
    }

    #[test]
    fn a_score_becomes_notes_a_person_could_draw() {
        let s = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=120\nK:C\nC D E F | G2 z2 [CEG]4 |\n");
        let roll = notes(&s);
        // Middle C is plain `C` in ABC, which is MIDI 60.
        assert_eq!(
            roll[0],
            Note {
                midi: 60,
                at: 0,
                len: 4
            },
            "{roll:?}"
        );
        assert_eq!(
            roll[1],
            Note {
                midi: 62,
                at: 4,
                len: 4
            }
        );
        assert_eq!(
            roll[2],
            Note {
                midi: 64,
                at: 8,
                len: 4
            }
        );
        assert_eq!(
            roll[3],
            Note {
                midi: 65,
                at: 12,
                len: 4
            }
        );
        // G2 is two units, then a two-unit rest, then a chord of three.
        assert_eq!(
            roll[4],
            Note {
                midi: 67,
                at: 16,
                len: 8
            }
        );
        let chord: Vec<&Note> = roll.iter().filter(|n| n.at == 32).collect();
        assert_eq!(
            chord.len(),
            3,
            "a chord is notes that start together: {roll:?}"
        );
        assert_eq!(
            chord.iter().map(|n| n.midi).collect::<Vec<_>>(),
            vec![60, 64, 67]
        );
        assert!(
            chord.iter().all(|n| n.len == 16),
            "and they share the length written after it"
        );
        assert_eq!(
            s.bar_ticks(),
            32,
            "4/4 of eighth notes is eight units, so thirty-two ticks"
        );
        assert_eq!(s.beat_ticks(), 8, "and four beats in it");
        assert_eq!(
            parse("X:1\nM:3/4\nL:1/8\nK:C\n").beat_ticks(),
            8,
            "a waltz has three of them"
        );
    }

    #[test]
    fn the_key_signature_decides_what_a_bare_letter_sounds_like() {
        // F in D major is F sharp, with no `^` written anywhere.
        let d = parse("X:1\nL:1/8\nK:D\nF G |\n");
        assert_eq!(notes(&d)[0].midi, 66, "F# above middle C");
        // The same letter in C major is plain F.
        let c = parse("X:1\nL:1/8\nK:C\nF G |\n");
        assert_eq!(notes(&c)[0].midi, 65);
        // A written natural beats the signature.
        let forced = parse("X:1\nL:1/8\nK:D\n=F G |\n");
        assert_eq!(notes(&forced)[0].midi, 65);
        // And a flat key flattens its own letters: B in F major is B flat.
        let f = parse("X:1\nL:1/8\nK:F\nB |\n");
        assert_eq!(notes(&f)[0].midi, 70);
        // A minor key uses the signature of its relative major: Dm is one flat.
        let dm = parse("X:1\nL:1/8\nK:Dm\nB |\n");
        assert_eq!(notes(&dm)[0].midi, 70);
    }

    #[test]
    fn lengths_survive_in_both_directions() {
        for (abc, ticks) in [
            ("A", 4u32),
            ("A2", 8),
            ("A4", 16),
            ("A/", 2),
            ("A/2", 2),
            ("A/4", 1),
            ("A3", 12),
        ] {
            let s = parse(&format!("X:1\nL:1/8\nK:C\n{abc} |\n"));
            assert_eq!(notes(&s)[0].len, ticks, "{abc} is {ticks} ticks");
        }
        assert_eq!(ticks_as_length(4), "");
        assert_eq!(ticks_as_length(8), "2");
        assert_eq!(ticks_as_length(2), "/");
        assert_eq!(ticks_as_length(1), "/4");
    }

    #[test]
    fn a_roll_drawn_by_hand_becomes_a_score_the_engine_can_read() {
        let like = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=100\nK:G\n");
        let drawn = vec![
            Note {
                midi: 67,
                at: 0,
                len: 8,
            },
            Note {
                midi: 71,
                at: 8,
                len: 8,
            },
            Note {
                midi: 74,
                at: 16,
                len: 16,
            },
        ];
        let made = from_notes(&drawn, &like);
        let text = emit(&made);
        assert!(text.contains("K:G"), "the header is kept: {text}");
        assert!(text.contains("Q:1/4=100"), "{text}");
        assert!(text.contains('|'), "and it is barred: {text}");
        assert_eq!(
            made.bars(),
            1,
            "thirty-two ticks is one bar of 4/4 in eighths: {text}"
        );
        // Round trip: the notes that come back are the notes that went in.
        assert_eq!(notes(&made), drawn, "{text}");
    }

    #[test]
    fn a_real_score_survives_the_round_trip_through_a_roll() {
        let s = parse("X:1\nM:4/4\nL:1/8\nQ:1/4=140\nK:Dm\nA2 B2 c2 d2 | e4 f4 |\n");
        let roll = notes(&s);
        let back = from_notes(&roll, &s);
        assert_eq!(notes(&back), roll, "every note came back:\n{}", emit(&back));
        assert_eq!(back.key(), "Dm");
        assert_eq!(back.bpm(), Some(140.0));
        assert_eq!(back.bars(), s.bars(), "and so did the bar count");
    }

    #[test]
    fn a_rest_is_the_gap_between_notes_and_comes_back_as_one() {
        let drawn = vec![
            Note {
                midi: 60,
                at: 0,
                len: 4,
            },
            Note {
                midi: 62,
                at: 16,
                len: 4,
            },
        ];
        let like = parse("X:1\nM:4/4\nL:1/8\nK:C\n");
        let made = from_notes(&drawn, &like);
        let text = emit(&made);
        assert!(text.contains('z'), "the gap is written as a rest: {text}");
        assert_eq!(notes(&made), drawn, "{text}");
    }

    #[test]
    fn a_score_with_no_fields_still_parses() {
        let s = parse("A2 B2 |");
        assert_eq!(s.voices.len(), 1);
        assert_eq!(s.bars(), 1);
        assert_eq!(s.key(), "C", "an unkeyed score is read as C");
        assert_eq!(parse("").bars(), 0);
    }
}
