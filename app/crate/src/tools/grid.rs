// The dot grid's text editing by coordinates, for the notes.grid tool: the same rules as the
// editor in the UI (ui/components/demo_uistudio/toolkits/dotgrid.ts). A grid is rows of
// characters, a space an empty cell. Box lines keep their arms (up, right, down, left), so lines
// that meet or cross join by themselves: ─ over │ becomes ┼, a line ending on a box side becomes
// ├. Pure (std only): tested by itself, `rustc --test crate/src/tools/grid.rs`.

use std::collections::HashMap;

pub type Cells = Vec<Vec<char>>;
pub type Pt = (usize, usize); // (row, column)

pub fn to_cells(grid: &str) -> Cells {
    grid.split('\n').map(|row| row.chars().collect()).collect()
}

pub fn to_grid(cells: &Cells) -> String {
    cells
        .iter()
        .map(|row| row.iter().collect::<String>())
        .collect::<Vec<_>>()
        .join("\n")
}

const UP: u8 = 8;
const RIGHT: u8 = 4;
const DOWN: u8 = 2;
const LEFT: u8 = 1;
const ARMS: [(char, u8); 11] = [
    ('─', RIGHT | LEFT),
    ('│', UP | DOWN),
    ('┌', RIGHT | DOWN),
    ('┐', DOWN | LEFT),
    ('└', UP | RIGHT),
    ('┘', UP | LEFT),
    ('├', UP | RIGHT | DOWN),
    ('┤', UP | DOWN | LEFT),
    ('┬', RIGHT | DOWN | LEFT),
    ('┴', UP | RIGHT | LEFT),
    ('┼', UP | RIGHT | DOWN | LEFT),
];

fn arms_of(ch: char) -> u8 {
    ARMS.iter().find(|(c, _)| *c == ch).map_or(0, |(_, arms)| *arms)
}

fn char_of(arms: u8) -> char {
    ARMS.iter().find(|(_, a)| *a == arms).map_or_else(
        || match arms {
            UP | DOWN => '│',
            RIGHT | LEFT => '─',
            _ => '┼',
        },
        |(c, _)| *c,
    )
}

type Acc = HashMap<Pt, u8>;

fn add(acc: &mut Acc, p: Pt, arms: u8) {
    *acc.entry(p).or_insert(0) |= arms;
}

/// The gathered arms joined with what each cell already had.
fn apply(cells: &mut Cells, acc: Acc) {
    for ((r, c), arms) in acc {
        if let Some(cell) = cells.get_mut(r).and_then(|row| row.get_mut(c)) {
            *cell = char_of(arms_of(*cell) | arms);
        }
    }
}

fn set(cells: &mut Cells, (r, c): Pt, ch: char) {
    if let Some(cell) = cells.get_mut(r).and_then(|row| row.get_mut(c)) {
        *cell = ch;
    }
}

/// A box line along one row or column: inner cells get both arms, the ends only the inward one,
/// so they join whatever they touch.
fn box_run(acc: &mut Acc, a: Pt, b: Pt) {
    if a.0 == b.0 {
        let (from, to) = (a.1.min(b.1), a.1.max(b.1));
        for c in from..=to {
            let arms = (if c > from { LEFT } else { 0 }) | (if c < to { RIGHT } else { 0 });
            add(acc, (a.0, c), if arms == 0 { RIGHT | LEFT } else { arms });
        }
    } else {
        let (from, to) = (a.0.min(b.0), a.0.max(b.0));
        for r in from..=to {
            let arms = (if r > from { UP } else { 0 }) | (if r < to { DOWN } else { 0 });
            add(acc, (r, a.1), if arms == 0 { UP | DOWN } else { arms });
        }
    }
}

/// The cells of a straight segment (Bresenham), both ends included.
fn segment(a: Pt, b: Pt) -> Vec<Pt> {
    let (mut r, mut c) = (a.0 as i64, a.1 as i64);
    let (r1, c1) = (b.0 as i64, b.1 as i64);
    let (dc, dr) = ((c1 - c).abs(), -(r1 - r).abs());
    let (sc, sr) = (if c < c1 { 1 } else { -1 }, if r < r1 { 1 } else { -1 });
    let mut err = dc + dr;
    let mut out = vec![];
    loop {
        out.push((r as usize, c as usize));
        if r == r1 && c == c1 {
            return out;
        }
        let e2 = 2 * err;
        if e2 >= dr {
            err += dr;
            c += sc;
        }
        if e2 <= dc {
            err += dc;
            r += sr;
        }
    }
}

/// A line from a to b. No `brush`: box lines, straight, or an elbow (along the row first, then the
/// column) when a and b are not aligned. A `brush` character: that character along the segment.
pub fn line(cells: &mut Cells, a: Pt, b: Pt, brush: Option<char>) {
    match brush {
        Some(ch) => segment(a, b).into_iter().for_each(|p| set(cells, p, ch)),
        None => {
            let mut acc = Acc::new();
            if a.0 == b.0 || a.1 == b.1 {
                box_run(&mut acc, a, b);
            } else {
                let elbow = (a.0, b.1);
                box_run(&mut acc, a, elbow);
                box_run(&mut acc, elbow, b);
            }
            apply(cells, acc);
        }
    }
}

/// A line that ends in an arrow head pointing where it went.
pub fn arrow(cells: &mut Cells, a: Pt, b: Pt, brush: Option<char>) {
    line(cells, a, b, brush);
    if a == b {
        return;
    }
    let from = if brush.is_none() && a.0 != b.0 && a.1 != b.1 { (a.0, b.1) } else { a };
    let head = if b.0 == from.0 {
        if b.1 > from.1 { '→' } else { '←' }
    } else if b.0 > from.0 {
        '↓'
    } else {
        '↑'
    };
    set(cells, b, head);
}

/// A rectangle's outline with corners a and b.
pub fn rect(cells: &mut Cells, a: Pt, b: Pt, brush: Option<char>) {
    let (top, bottom, left, right) = (a.0.min(b.0), a.0.max(b.0), a.1.min(b.1), a.1.max(b.1));
    if top == bottom || left == right {
        return line(cells, a, b, brush);
    }
    let sides = [
        ((top, left), (top, right)),
        ((bottom, left), (bottom, right)),
        ((top, left), (bottom, left)),
        ((top, right), (bottom, right)),
    ];
    match brush {
        Some(_) => sides.iter().for_each(|(p, q)| line(cells, *p, *q, brush)),
        None => {
            let mut acc = Acc::new();
            sides.iter().for_each(|(p, q)| box_run(&mut acc, *p, *q));
            apply(cells, acc);
        }
    }
}

/// Every cell of the region (top, left, rows × cols) takes `ch`.
pub fn fill(cells: &mut Cells, top: usize, left: usize, rows: usize, cols: usize, ch: char) {
    for r in top..top.saturating_add(rows) {
        for c in left..left.saturating_add(cols) {
            set(cells, (r, c), ch);
        }
    }
}

/// `text` written from (r, c): a space keeps the cell as it was.
pub fn text(cells: &mut Cells, (r, c): Pt, text: &str) {
    for (i, ch) in text.chars().enumerate() {
        if ch != ' ' {
            set(cells, (r, c + i), ch);
        }
    }
}

/// Text broken into lines of at most `width` characters, at spaces (a longer word is cut); blank
/// lines stay.
pub fn wrap(text: &str, width: usize) -> Vec<String> {
    let width = width.max(1);
    let mut lines = vec![];
    for paragraph in text.split('\n') {
        let mut line = String::new();
        for word in paragraph.split_whitespace() {
            let mut word: Vec<char> = word.chars().collect();
            while word.len() > width {
                if !line.is_empty() {
                    lines.push(std::mem::take(&mut line));
                }
                lines.push(word.drain(..width).collect());
            }
            let word: String = word.into_iter().collect();
            if line.is_empty() {
                line = word;
            } else if line.chars().count() + 1 + word.chars().count() <= width {
                line.push(' ');
                line.push_str(&word);
            } else {
                lines.push(std::mem::replace(&mut line, word));
            }
        }
        lines.push(line);
    }
    lines
}

/// The region emptied and `text` written into it, wrapped to its width; what does not fit is dropped.
pub fn write_wrapped(cells: &mut Cells, top: usize, left: usize, rows: usize, cols: usize, text: &str) {
    fill(cells, top, left, rows, cols, ' ');
    for (i, row) in wrap(text, cols).iter().take(rows).enumerate() {
        for (j, ch) in row.chars().enumerate() {
            set(cells, (top + i, left + j), ch);
        }
    }
}

/// What is drawn, cropped to its box and where its first cell sat on the grid (row, column); None
/// for a blank grid.
pub fn crop(cells: &Cells) -> Option<(Vec<String>, usize, usize)> {
    let (mut top, mut left, mut bottom, mut right) = (usize::MAX, usize::MAX, 0, 0);
    let mut any = false;
    for (r, row) in cells.iter().enumerate() {
        for (c, ch) in row.iter().enumerate() {
            if *ch != ' ' {
                any = true;
                (top, left, bottom, right) = (top.min(r), left.min(c), bottom.max(r), right.max(c));
            }
        }
    }
    any.then(|| {
        let rows = (top..=bottom)
            .map(|r| (left..=right).map(|c| cells[r].get(c).copied().unwrap_or(' ')).collect::<String>())
            .collect();
        (rows, top, left)
    })
}

/// Rows with their coordinates: a header of column numbers (one digit per line, so any column
/// reads straight down) and each row's number. `top` and `left` are where the first row and
/// column sit on the grid.
pub fn with_rulers(rows: &[String], top: usize, left: usize) -> String {
    let width = rows.iter().map(|r| r.chars().count()).max().unwrap_or(0);
    let places = (left + width.max(1) - 1).to_string().len();
    let gutter = (top + rows.len().max(1) - 1).to_string().len();
    let mut out: Vec<String> = (0..places)
        .map(|k| {
            let digits: String = (0..width)
                .map(|j| {
                    let n = (left + j).to_string();
                    let d = (n.len() + k).checked_sub(places);
                    d.map_or(' ', |d| n.as_bytes()[d] as char)
                })
                .collect();
            format!("{}{}", " ".repeat(gutter + 3), digits)
        })
        .collect();
    out.extend(rows.iter().enumerate().map(|(i, row)| format!("{:>gutter$} │ {}", top + i, row.trim_end())));
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    const BLANK: &str = "     \n     \n     ";

    fn dots(cells: &Cells) -> Vec<String> {
        to_grid(cells).replace(' ', ".").split('\n').map(String::from).collect()
    }

    #[test]
    fn a_box_and_crossing_lines_join() {
        let mut c = to_cells("     \n     \n     ");
        rect(&mut c, (0, 0), (2, 4), None);
        assert_eq!(dots(&c), ["┌───┐", "│...│", "└───┘"]);
        let mut c = to_cells("   \n   \n   ");
        line(&mut c, (1, 0), (1, 2), None);
        line(&mut c, (0, 1), (2, 1), None);
        assert_eq!(dots(&c), [".│.", "─┼─", ".│."], "crossing lines join");
        let mut c = to_cells("      \n      \n      ");
        rect(&mut c, (0, 0), (2, 3), None);
        line(&mut c, (1, 3), (1, 5), None);
        assert_eq!(dots(&c), ["┌──┐..", "│..├──", "└──┘.."], "a line leaving a box side makes a T");
    }

    #[test]
    fn lines_with_a_brush_and_arrows() {
        let mut c = to_cells(BLANK);
        line(&mut c, (0, 0), (2, 4), Some('#'));
        assert_eq!(dots(&c)[0].chars().next(), Some('#'));
        assert_eq!(dots(&c)[2].chars().last(), Some('#'), "both ends included");
        let mut c = to_cells("     \n     \n     ");
        arrow(&mut c, (1, 0), (1, 4), None);
        assert_eq!(dots(&c)[1], "────→", "an arrow ends in a head");
        let mut c = to_cells("     \n     \n     ");
        arrow(&mut c, (0, 0), (2, 4), None);
        assert_eq!(dots(&c), ["────┐", "....│", "....↓"], "an elbow: along the row, then down");
    }

    #[test]
    fn fill_text_and_what_falls_off() {
        let mut c = to_cells(BLANK);
        fill(&mut c, 1, 1, 5, 2, '#');
        assert_eq!(dots(&c), [".....", ".##..", ".##.."], "what falls off the grid is dropped");
        text(&mut c, (0, 3), "a b");
        assert_eq!(dots(&c)[0], "...a.", "a space keeps the cell; the rest falls off");
        text(&mut c, (1, 0), "x x");
        assert_eq!(dots(&c)[1], "x#x..", "the space between the x's kept the fill under it");
    }

    #[test]
    fn wrapping_into_a_region() {
        assert_eq!(wrap("aa bb cc", 5), ["aa bb", "cc"]);
        assert_eq!(wrap("abcdefgh", 3), ["abc", "def", "gh"], "a long word is cut");
        assert_eq!(wrap("a\n\nb", 5), ["a", "", "b"], "a blank paragraph keeps its line");
        let mut c = to_cells(BLANK);
        write_wrapped(&mut c, 0, 1, 2, 4, "ab cd ef");
        assert_eq!(dots(&c), [".ab..", ".cd..", "....."], "two rows of four columns, from column 1");
    }

    #[test]
    fn crop_and_rulers_say_where_things_are() {
        assert_eq!(crop(&to_cells("   \n   ")), None, "a blank grid has nothing to show");
        let (rows, top, left) = crop(&to_cells("      \n  ab  \n  c   ")).unwrap();
        assert_eq!((rows.clone(), top, left), (vec!["ab".to_string(), "c ".to_string()], 1, 2), "cropped, and where it sat");
        assert_eq!(with_rulers(&rows, top, left), "    23\n1 │ ab\n2 │ c", "the grid's own coordinates");
        assert_eq!(with_rulers(&["x".into()], 4, 12), "    1\n    2\n4 │ x", "a column of two digits reads downwards");
        assert_eq!(with_rulers(&["abc".into()], 0, 9), "     11\n    901\n0 │ abc", "a number shorter than the widest leaves its leading place blank");
    }
}
